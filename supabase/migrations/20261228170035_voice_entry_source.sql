-- Keep the two server-only entry points. Only the non-login writer can call
-- the shared implementation. Neither the payload nor session state chooses
-- the activity source. No table defaults or RLS policies change.
grant kirana_writer to current_user with inherit true, set true;
grant create on schema private to kirana_writer;

-- Posting logic from 20261228150127 with source validation, fingerprinting
-- and an explicit activity source. Run with the calling wrapper's RLS role.
create function private.post_transaction_core(
  p_actor uuid, p_shop uuid, p_key uuid, p_body jsonb, p_source text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  op text := p_body->>'kind';
  kind public.event_kind;
  fingerprint_value text;
  prior public.idempotency_records%rowtype;
  event uuid := gen_random_uuid();
  product public.products%rowtype;
  customer uuid;
  qty public.shop_quantity;
  on_hand numeric;
  balance numeric;
  total bigint;
  received bigint;
  debt bigint;
  reason text;
  item record;
  computed numeric := 0;
begin
  perform set_config('kirana.actor',p_actor::text,true);
  if not exists (select from public.shop_memberships where user_id=p_actor and shop_id=p_shop) then
    raise exception 'Membership required' using errcode='42501';
  end if;
  perform set_config('kirana.shop',p_shop::text,true);
  if p_key is null or jsonb_typeof(p_body) is distinct from 'object' or length(p_body::text)>64000 then
    raise exception 'Invalid submission';
  end if;
  if p_source is null or p_source not in ('manual','voice') or p_body ? 'source' then
    raise exception 'Invalid transaction source' using errcode='22023';
  end if;
  if p_source = 'voice' then
    if op is null or op not in ('purchase','sale','repayment','expense') then
      raise exception 'Invalid voice entry' using errcode='22023';
    end if;
    -- Separate voice retries without changing any pre-upgrade manual fingerprint.
    p_body := p_body || jsonb_build_object('source', p_source);
  end if;
  fingerprint_value := encode(sha256(convert_to(p_body::text,'UTF8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended(p_shop::text||p_actor::text||p_key::text,0));
  select * into prior from public.idempotency_records
    where shop_id=p_shop and actor_id=p_actor and submission_key=p_key;
  if found then
    if prior.fingerprint <> fingerprint_value then raise exception 'Submission changed'; end if;
    return prior.event_id;
  end if;

  if op in ('sale','purchase','expense','repayment') then
    if (p_body->>'total') !~ '^[1-9][0-9]{0,18}$' or p_body->>'total' is null then
      raise exception 'Invalid amount';
    end if;
    total := (p_body->>'total')::bigint;
  end if;

  if op in ('purchase','sale') then
    kind := op::public.event_kind;
    if jsonb_typeof(p_body->'lines') is distinct from 'array'
      or jsonb_array_length(p_body->'lines') not between 1 and 100 then
      raise exception 'Invalid items';
    end if;

    -- Lock each distinct product in a global order before checking availability.
    for item in
      select (l->>'product')::uuid as id, sum((l->>'quantity')::public.shop_quantity) as units,
        sum(round((l->>'quantity')::numeric * (l->>'price')::bigint)) as amount,
        bool_and(coalesce((l->>'quantity')::numeric > 0 and
          (l->>'price') ~ '^[1-9][0-9]{0,18}$' and
          round((l->>'quantity')::numeric * (l->>'price')::bigint)>0,false)) as valid,
        bool_and((l->>'quantity')::numeric = trunc((l->>'quantity')::numeric)) as whole
      from jsonb_array_elements(p_body->'lines') l group by 1 order by 1
    loop
      select * into product from public.products
        where shop_id=p_shop and id=item.id for no key update;
      if not found then raise exception 'Unknown product'; end if;
      if not item.valid or (product.unit in ('piece','pack') and not item.whole) then
        raise exception 'Invalid items';
      end if;
      computed := computed + item.amount;
      if op='sale' then
        select coalesce(sum(quantity_delta),0) into on_hand from public.inventory_movements
          where shop_id=p_shop and product_id=item.id;
        if item.units > on_hand then raise exception 'Insufficient stock'; end if;
      end if;
    end loop;
    if computed is distinct from total then raise exception 'Total changed'; end if;

    if op='sale' then
      if (p_body->>'received') !~ '^[0-9]{1,19}$' then raise exception 'Invalid settlement'; end if;
      received := (p_body->>'received')::bigint;
      if received is null or not (case p_body->>'settlement'
        when 'paid' then received=total when 'credit' then received=0
        when 'partial' then received>0 and received<total else false end) then
        raise exception 'Invalid settlement';
      end if;
      debt := total-received;
    elsif p_body->>'supplier' is not null and p_body->>'reference' is not null
      and (p_body->'allowDuplicate') is distinct from 'true'::jsonb then
      perform pg_advisory_xact_lock(hashtextextended(p_shop::text||lower(p_body->>'supplier')||lower(p_body->>'reference'),1));
      if exists (select from public.purchases where shop_id=p_shop
        and lower(supplier)=lower(p_body->>'supplier') and lower(bill_reference)=lower(p_body->>'reference')) then
        raise exception 'Duplicate bill';
      end if;
    end if;
  elsif op='adjustment' then
    kind := 'stock_correction';
    reason := btrim(p_body->>'reason');
    select * into product from public.products
      where id=(p_body->>'product')::uuid and shop_id=p_shop for no key update;
    if not found then raise exception 'Unknown product'; end if;
    select coalesce(sum(quantity_delta),0) into on_hand from public.inventory_movements
      where shop_id=p_shop and product_id=product.id;
    if on_hand is distinct from (p_body->>'expected')::public.shop_quantity then raise exception 'Stock changed'; end if;
    qty := (p_body->>'count')::public.shop_quantity;
    if qty is null or qty<0 or qty=on_hand then raise exception 'Invalid count'; end if;
    qty := qty-on_hand;
  elsif op='product' then
    kind := 'opening_stock';
    qty := (p_body->>'count')::public.shop_quantity;
    if qty is null or qty<0 then raise exception 'Invalid count'; end if;
    insert into public.products(id,shop_id,name,unit,selling_price_paise,low_stock_threshold)
    values(event,p_shop,btrim(p_body->>'name'),(p_body->>'unit')::public.product_unit,
      (p_body->>'price')::bigint,(p_body->>'threshold')::public.shop_quantity)
    returning * into product;
  elsif op='customer' then
    customer := event;
    debt := (p_body->>'opening')::bigint;
    if debt is null then
      kind := 'customer_created';
    else
      if debt<=0 then raise exception 'Invalid amount'; end if;
      kind := 'opening_debt';
      reason := btrim(p_body->>'reason');
    end if;
    insert into public.customers(id,shop_id,name,phone)
      values(customer,p_shop,btrim(p_body->>'name'),p_body->>'phone');
  elsif op='repayment' then
    kind := 'repayment';
    debt := -total;
  elsif op='expense' then
    kind := 'expense';
  else
    raise exception 'Invalid submission';
  end if;

  if op='repayment' or (op='sale' and debt>0) then
    customer := (p_body->>'customer')::uuid;
    perform 1 from public.customers where shop_id=p_shop and id=customer for no key update;
    if not found then raise exception 'Unknown customer'; end if;
    select coalesce(sum(delta_paise),0) into balance from public.customer_ledger_entries
      where shop_id=p_shop and customer_id=customer;
    if balance+debt < 0 then raise exception 'Excess repayment'; end if;
    if balance is distinct from (p_body->>'expected')::numeric then raise exception 'Balance changed'; end if;
  end if;

  insert into public.activity_events(id,shop_id,actor_id,kind,reason,posted_at,source)
    values(event,p_shop,p_actor,kind,reason,clock_timestamp(),p_source);
  if op='purchase' then
    insert into public.purchases(id,shop_id,total_paise,supplier,bill_reference)
      values(event,p_shop,total,p_body->>'supplier',p_body->>'reference');
    insert into public.purchase_items(shop_id,purchase_id,line_number,product_id,product_label,unit,quantity,unit_price_paise)
      select p_shop,event,n,p.id,p.name,p.unit,(l->>'quantity')::numeric,(l->>'price')::bigint
      from jsonb_array_elements(p_body->'lines') with ordinality as lines(l,n)
      join public.products p on p.shop_id=p_shop and p.id=(l->>'product')::uuid;
  elsif op='sale' then
    insert into public.sales(id,shop_id,total_paise,received_paise,customer_id)
      values(event,p_shop,total,received,customer);
    insert into public.sale_items(shop_id,sale_id,line_number,product_id,product_label,unit,quantity,unit_price_paise)
      select p_shop,event,n,p.id,p.name,p.unit,(l->>'quantity')::numeric,(l->>'price')::bigint
      from jsonb_array_elements(p_body->'lines') with ordinality as lines(l,n)
      join public.products p on p.shop_id=p_shop and p.id=(l->>'product')::uuid;
  elsif op='repayment' then
    insert into public.repayments(id,shop_id,customer_id,amount_paise) values(event,p_shop,customer,total);
  elsif op='expense' then
    insert into public.expenses(id,shop_id,description,amount_paise)
      values(event,p_shop,btrim(p_body->>'description'),total);
  end if;

  if op in ('purchase','sale') then
    insert into public.inventory_movements(shop_id,event_id,product_id,unit,kind,quantity_delta)
      select p_shop,event,p.id,p.unit,kind,
        sum((l->>'quantity')::numeric) * case when op='sale' then -1 else 1 end
      from jsonb_array_elements(p_body->'lines') l
      join public.products p on p.shop_id=p_shop and p.id=(l->>'product')::uuid
      group by p.id,p.unit order by p.id;
  elsif qty<>0 then
    insert into public.inventory_movements(shop_id,event_id,product_id,unit,kind,quantity_delta)
      values(p_shop,event,product.id,product.unit,kind,qty);
  end if;
  if debt<>0 then
    insert into public.customer_ledger_entries(shop_id,customer_id,event_id,kind,delta_paise)
      values(p_shop,customer,event,kind,debt);
  end if;
  insert into public.idempotency_records(shop_id,actor_id,submission_key,fingerprint,event_id)
    values(p_shop,p_actor,p_key,fingerprint_value,event);
  return event;
end;
$$;
revoke all on function private.post_transaction_core(uuid,uuid,uuid,jsonb,text)
  from public, anon, authenticated, kirana_app;
alter function private.post_transaction_core(uuid,uuid,uuid,jsonb,text) owner to kirana_writer;

-- Preserve the existing function identity, owner and grants for manual callers.
create or replace function private.post_transaction(
  p_actor uuid, p_shop uuid, p_key uuid, p_body jsonb
) returns uuid language sql security definer set search_path = '' as $$
  select private.post_transaction_core(p_actor, p_shop, p_key, p_body, 'manual')
$$;

create function private.post_voice_transaction(
  p_actor uuid, p_shop uuid, p_key uuid, p_body jsonb
) returns uuid language sql security definer set search_path = '' as $$
  select private.post_transaction_core(p_actor, p_shop, p_key, p_body, 'voice')
$$;
revoke all on function private.post_voice_transaction(uuid,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function private.post_voice_transaction(uuid,uuid,uuid,jsonb) to kirana_app;
alter function private.post_voice_transaction(uuid,uuid,uuid,jsonb) owner to kirana_writer;

revoke create on schema private from kirana_writer;
revoke kirana_writer from current_user;
