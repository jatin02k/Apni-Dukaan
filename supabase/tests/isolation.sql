begin;
do $$
begin
  if (select count(*) from public.shops) <> 2 then raise exception 'Expected two shops'; end if;
end;
$$;

-- Check both directions with nonempty fixtures on every business table.
set local role authenticated;
do $$
declare
  n integer;
  owner_id uuid;
  shop uuid;
  t text;
  visible bigint;
  other_rows bigint;
begin
  for n in 1..2 loop
    owner_id := ('00000000-0000-4000-8000-00000000000' || n)::uuid;
    perform set_config('request.jwt.claims',
      json_build_object('sub',owner_id,'role','authenticated','is_anonymous',false)::text, true);
    select id into strict shop from public.shops;
    if (select user_id from public.shop_memberships) <> owner_id then raise exception 'Wrong membership'; end if;
    if public.onboard_shop('Ignored') <> shop then raise exception 'Repeated setup'; end if;
    foreach t in array array['shops','shop_memberships','products','customers','activity_events',
      'inventory_movements','purchases','purchase_items','sales','sale_items','repayments',
      'customer_ledger_entries','expenses','idempotency_records']
    loop
      if not (select relrowsecurity from pg_class where oid = ('public.'||t)::regclass) then
        raise exception 'RLS disabled on %', t;
      end if;
      if has_table_privilege('anon','public.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        or has_table_privilege('authenticated','public.'||t,'INSERT,UPDATE,DELETE,TRUNCATE') then
        raise exception 'Unexpected privilege for %', t;
      end if;
      if t = 'idempotency_records' then
        if has_table_privilege('authenticated','public.'||t,'SELECT') then raise exception 'Receipt leak'; end if;
        continue;
      end if;
      execute format('select count(*), count(*) filter (where %I <> $1) from public.%I',
        case when t = 'shops' then 'id' else 'shop_id' end,t) into visible,other_rows using shop;
      if visible = 0 or other_rows <> 0 then raise exception 'Isolation failed for %', t; end if;
    end loop;
    if (select sum(delta_paise) from public.customer_ledger_entries) <> 3000*n
      or (select sum(quantity_delta) from public.inventory_movements) <> 2 then raise exception 'Bad balances'; end if;
    begin
      insert into public.shop_memberships(shop_id,user_id) values (shop,owner_id);
      raise exception 'Self-assignment allowed';
    exception when insufficient_privilege then null; end;
    begin
      update public.shops set name = 'Changed';
      raise exception 'Direct writes allowed';
    exception when insufficient_privilege then null; end;
  end loop;
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000099","role":"authenticated","is_anonymous":true}',true);
  begin
    perform public.onboard_shop('Guest shop');
    raise exception 'Anonymous auth user created a shop';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{}',true);
  if exists (select from public.shops) then raise exception 'Missing identity leaked shops'; end if;
  begin
    perform public.onboard_shop('Unverified');
    raise exception 'Unverified setup allowed';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000099","role":"authenticated","is_anonymous":false}',true);
  begin
    perform public.onboard_shop('Orphan');
    raise exception 'Missing auth user allowed';
  exception when foreign_key_violation then null; end;
  begin
    perform public.onboard_shop('   ');
    raise exception 'Empty name allowed';
  exception when invalid_parameter_value then null; end;
end;
$$;

set local role anon;
do $$
begin
  begin
    perform public.onboard_shop('Unauthorized');
    raise exception 'Anonymous execution';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.products;
    raise exception 'Anonymous read';
  exception when insufficient_privilege then null; end;
end;
$$;

-- The database must also reject invalid writes from a privileged migration account.
reset role;
do $$
declare
  a uuid := (select id from public.shops where name='Sharma Kirana');
  b uuid := (select id from public.shops where name='Joshi Stores');
  actor uuid := (select user_id from public.shop_memberships where shop_id=a);
  product uuid := (select id from public.products where shop_id=a);
  event uuid;
begin
  if a is null or b is null or exists (select from public.shops where name='Orphan') then raise exception 'Nonatomic setup'; end if;
  begin
    update public.sales set customer_id = (select id from public.customers where shop_id=b) where shop_id=a;
    raise exception 'Cross-shop customer';
  exception when foreign_key_violation then null; end;
  begin
    update public.purchase_items set product_id = (select id from public.products where shop_id=b) where shop_id=a;
    raise exception 'Cross-shop product';
  exception when foreign_key_violation then null; end;
  begin
    update public.sale_items set sale_id = (select id from public.sales where shop_id=b) where shop_id=a;
    raise exception 'Cross-shop sale';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.activity_events(shop_id,actor_id,kind) values (a,actor,'sale') returning id into event;
    insert into public.customer_ledger_entries(shop_id,event_id,kind,customer_id,delta_paise)
      values(a,event,'sale',(select id from public.customers where shop_id=b),1);
    raise exception 'Cross-shop debt';
  exception when foreign_key_violation then null; end;
  begin
    update public.inventory_movements set quantity_delta = -1 where kind='sale';
    raise exception 'Movement edit allowed';
  exception when sqlstate '55000' then null; end;
  begin
    delete from public.inventory_movements where shop_id=a;
    raise exception 'Movement removal allowed';
  exception when sqlstate '55000' then null; end;
  begin
    update public.activity_events set posted_at=now() where shop_id=a;
    raise exception 'Event edit allowed';
  exception when sqlstate '55000' then null; end;
  insert into public.activity_events(shop_id,actor_id,kind) values (a,actor,'sale') returning id into event;
  begin
    insert into public.inventory_movements(shop_id,event_id,product_id,unit,kind,quantity_delta)
      values (a,event,product,'pack','sale',1);
    raise exception 'Stock sign';
  exception when check_violation then null; end;
  begin
    insert into public.inventory_movements(shop_id,event_id,product_id,unit,kind,quantity_delta)
      values (a,event,product,'pack','sale',-3);
    raise exception 'Negative balance allowed';
  exception when check_violation then null; end;
  insert into public.activity_events(shop_id,actor_id,kind,reason,original_id)
    values (a,actor,'reversal','Wrong sale',(select id from public.sales where shop_id=a))
    returning id into event;
  begin
    insert into public.inventory_movements(shop_id,event_id,product_id,unit,kind,quantity_delta)
      values (a,event,product,'pack','reversal',4);
    raise exception 'Mismatched reversal allowed';
  exception when check_violation then null; end;
  insert into public.inventory_movements(shop_id,event_id,product_id,unit,kind,quantity_delta)
    values (a,event,product,'pack','reversal',5);
  if (select sum(quantity_delta) from public.inventory_movements where shop_id=a) <> 7 then
    raise exception 'Incorrect reversed stock';
  end if;
  begin
    insert into public.activity_events(shop_id,actor_id,kind) values (a,actor,'repayment') returning id into event;
    insert into public.customer_ledger_entries(shop_id,event_id,kind,customer_id,delta_paise)
      values(a,event,'repayment',(select id from public.customers where shop_id=a),1);
    raise exception 'Credit sign';
  exception when check_violation then null; end;
  begin
    update public.sales set received_paise = total_paise + 1;
    raise exception 'Excess receipts';
  exception when check_violation then null; end;
  begin
    update public.sales set customer_id = null;
    raise exception 'Unassigned credit';
  exception when check_violation then null; end;
  begin
    update public.sale_items set quantity = 1.5;
    raise exception 'Fractional pack';
  exception when check_violation then null; end;
  begin
    perform 1.2345::public.shop_quantity;
    raise exception 'Excess precision';
  exception when check_violation then null; end;
  begin
    update public.expenses set amount_paise = 0;
    raise exception 'Zero expense';
  exception when check_violation then null; end;
  begin
    update public.idempotency_records set submission_key = '00000000-0000-4000-8000-000000000010';
    raise exception 'Repeated submission key';
  exception when unique_violation then null; end;
end;
$$;
-- A still-valid user identity without membership cannot read its former tenant.
-- Use a new shop because historical activity deliberately references the posting membership.
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000004');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000004","role":"authenticated","is_anonymous":false}';
select public.onboard_shop('  New shop  ') as new_shop_id \gset
reset role;
insert into public.products(shop_id,name,unit) values (:'new_shop_id','Rice','kg');
set local role authenticated;
do $$
begin
  if (select count(*) from public.products) <> 1 or (select name from public.shops) <> 'New shop' then
    raise exception 'New owner cannot access shop';
  end if;
end;
$$;
reset role;
-- The shop creation event now permanently references its owner.
do $$
begin
  delete from public.shop_memberships where user_id='00000000-0000-4000-8000-000000000004';
  raise exception 'Deleted audited membership';
exception when foreign_key_violation then null;
end;
$$;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000009","role":"authenticated","is_anonymous":false}';
set local role authenticated;
do $$
begin
  if exists (select from public.shops) or exists (select from public.products) then
    raise exception 'Nonmember gained access';
  end if;
end;
$$;
rollback;
\echo 'Isolation, access and constraint checks passed'
