-- Existing ledgers must already reconcile. Never synthesize a correcting entry.
do $$
begin
  lock table public.inventory_movements in share row exclusive mode;
  if exists (
    select 1 from public.inventory_movements
    group by shop_id, product_id having sum(quantity_delta) < 0
  ) then
    raise exception 'Existing stock is negative' using errcode = '23514';
  end if;
end;
$$;

create function private.check_inventory_movement() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  on_hand numeric;
begin
  -- At repeatable read, a waiter could still see a pre-lock ledger snapshot.
  if current_setting('transaction_isolation') = 'repeatable read' then
    raise exception 'Stock writes require read committed or serializable isolation'
      using errcode = '0A000';
  end if;

  -- Serialize movements for this product. Read the ledger in a separate statement
  -- after acquiring the lock so a waiting writer sees the previous commit.
  perform 1 from public.products
    where shop_id = new.shop_id and id = new.product_id for no key update;
  if not found then
    raise exception 'Unknown shop product' using errcode = '23503';
  end if;

  if new.kind = 'reversal' and not exists (
    select 1 from public.activity_events e
    join public.inventory_movements m on m.shop_id = e.shop_id and m.event_id = e.original_id
    where e.shop_id = new.shop_id and e.id = new.event_id
      and m.product_id = new.product_id and m.kind <> 'reversal'
      and m.quantity_delta = -new.quantity_delta
  ) then
    raise exception 'Invalid stock reversal' using errcode = '23514';
  end if;

  if new.quantity_delta < 0 then
    select coalesce(sum(quantity_delta), 0) into on_hand
      from public.inventory_movements
      where shop_id = new.shop_id and product_id = new.product_id;
    if on_hand + new.quantity_delta < 0 then
      raise exception 'Insufficient stock' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.check_inventory_movement() from public, anon, authenticated;
create trigger check_inventory_movement before insert on public.inventory_movements
  for each row execute function private.check_inventory_movement();

create function private.reject_ledger_edit() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'Posted history is append-only' using errcode = '55000';
end;
$$;
revoke all on function private.reject_ledger_edit() from public, anon, authenticated;
create trigger immutable_movements before update or delete on public.inventory_movements
  for each row execute function private.reject_ledger_edit();
create trigger immutable_events before update or delete on public.activity_events
  for each row execute function private.reject_ledger_edit();
