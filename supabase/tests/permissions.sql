-- Run after the upgrade and after a clean install. All fixtures roll back.
begin;
do $$
declare
  owner_id uuid := '00000000-0000-4000-8000-000000000001';
  tenant uuid := (select shop_id from public.shop_memberships where user_id=owner_id);
  other uuid := (select shop_id from public.shop_memberships where user_id<>owner_id limit 1);
  other_product uuid := (select id from public.products where shop_id=other limit 1);
  other_customer uuid := (select id from public.customers where shop_id=other limit 1);
  staff uuid := gen_random_uuid();
  code uuid;
  item uuid;
  unpriced uuid;
  buyer uuid;
  k uuid := gen_random_uuid();
  receipt uuid;
  discounted uuid;
  line jsonb;
  sale jsonb;
  forged jsonb;
  before_events bigint;
begin
  if has_function_privilege('authenticated','private.sale_prices(uuid,uuid,uuid,uuid[])','execute')
    or has_function_privilege('anon','public.customer_balance(uuid)','execute')
    or has_function_privilege('kirana_app','private.customer_lookup(uuid)','execute')
  then raise exception 'Excess quote or customer privileges'; end if;
  insert into auth.users(id,email) values(staff,'staff@example.invalid');
  set local role kirana_app;
  code:=private.post_transaction(owner_id,tenant,gen_random_uuid(),
    '{"kind":"invite","name":"Meena","email":"staff@example.invalid"}');
  perform private.join_shop(staff,'staff@example.invalid',tenant,code);
  item:=private.post_transaction(owner_id,tenant,gen_random_uuid(),
    '{"kind":"product","name":"Rice","unit":"pack","price":"200000","count":"4"}');
  unpriced:=private.post_transaction(owner_id,tenant,gen_random_uuid(),
    '{"kind":"product","name":"Unpriced","unit":"pack","count":"4"}');
  buyer:=private.post_transaction(staff,tenant,gen_random_uuid(),'{"kind":"customer","name":"Dev"}');
  line:=jsonb_build_object('product',item,'quantity','1','price','200000','listedPrice','200000');
  sale:=jsonb_build_object('kind','sale','settlement','partial','total','200000','received','50000',
    'customer',buyer,'expected','0','lines',jsonb_build_array(line));
  if private.sale_prices(staff,tenant,k,array[item,other_product])->'prices'
    is distinct from jsonb_build_object(item::text,'200000') then raise exception 'Quote isolation'; end if;
  begin
    perform private.sale_prices(staff,other,k,array[other_product]);
    raise exception 'Cross-shop quote';
  exception when insufficient_privilege then null; end;
  set local role authenticated;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated','is_anonymous',false)::text,true);
  if public.customer_balance(other_customer) is not null then raise exception 'Cross-shop balance'; end if;
  reset role;
  select count(*) into before_events from public.activity_events;
  set local role kirana_app;
  foreach forged in array array[
    sale||jsonb_build_object('total','100000','lines',jsonb_build_array(line||'{"price":"100000","listedPrice":"100000"}')),
    sale||jsonb_build_object('total','100000','lines',jsonb_build_array(line||'{"price":"100000","overrideReason":"Discount"}')),
    sale||jsonb_build_object('total','400000','lines',jsonb_build_array(line||'{"price":"100000"}',line||'{"price":"300000"}')),
    sale||jsonb_build_object('lines',jsonb_build_array(line||jsonb_build_object('product',unpriced))),
    sale||jsonb_build_object('lines',jsonb_build_array(line||jsonb_build_object('product',other_product))),
    sale||jsonb_build_object('customer',other_customer)
  ] loop
    begin
      perform private.post_transaction(staff,tenant,k,forged);
      raise exception 'Accepted tampered sale';
    exception when raise_exception then
      if sqlerrm not in ('Price changed','Price missing','Unknown product','Unknown customer') then raise; end if;
    end;
    begin
      perform private.post_voice_transaction(staff,tenant,k,forged);
      raise exception 'Accepted tampered voice sale';
    exception when raise_exception then
      if sqlerrm not in ('Price changed','Price missing','Unknown product','Unknown customer') then raise; end if;
    end;
  end loop;
  begin
    perform private.post_voice_transaction(staff,tenant,k,'{"kind":"expense","total":"500","description":"Transport"}');
    raise exception 'Employee voice expense';
  exception when insufficient_privilege then null; end;
  begin
    perform private.post_transaction(owner_id,tenant,k,sale||jsonb_build_object('total','100000',
      'lines',jsonb_build_array(line||'{"price":"100000","overrideReason":" "}')));
    raise exception 'Missing owner reason';
  exception when raise_exception then if sqlerrm<>'Price changed' then raise; end if; end;
  reset role;
  if (select count(*) from public.activity_events)<>before_events or exists(select from public.idempotency_records where submission_key=k)
    then raise exception 'Failed post left effects'; end if;
  set local role kirana_app;
  receipt:=private.post_voice_transaction(staff,tenant,k,sale);
  perform private.post_transaction(staff,tenant,gen_random_uuid(),jsonb_build_object(
    'kind','repayment','customer',buyer,'expected','150000','total','50000'));
  discounted:=private.post_transaction(owner_id,tenant,gen_random_uuid(),jsonb_build_object(
    'kind','sale','total','190000','received','190000','settlement','paid',
    'lines',jsonb_build_array(line||'{"price":"190000","overrideReason":"Wholesale"}')));
  perform private.post_transaction(owner_id,tenant,gen_random_uuid(),jsonb_build_object(
    'kind','edit_product','product',item,'name','Rice','revision',0,'price','210000'));
  if private.sale_prices(staff,tenant,k,array[item]) is distinct from '{"retry":true}'::jsonb
    or private.post_voice_transaction(staff,tenant,k,sale)<>receipt then raise exception 'Lost retry'; end if;
  begin
    perform private.post_transaction(staff,tenant,gen_random_uuid(),sale);
    raise exception 'Stale sale';
  exception when raise_exception then if sqlerrm<>'Price changed' then raise; end if; end;
  reset role;
  if (select sum(quantity_delta) from public.inventory_movements where product_id=item)<>2
    or (select sum(delta_paise) from public.customer_ledger_entries where customer_id=buyer)<>100000
    or not exists(select from public.sale_items where sale_id=discounted and listed_paise=200000
      and unit_price_paise=190000 and override_reason='Wholesale')
    or not exists(select from public.activity_events where id=receipt and actor_id=staff and source='voice')
    then raise exception 'Price audit or ledger mismatch'; end if;
  set local role kirana_app;
  perform private.post_transaction(owner_id,tenant,gen_random_uuid(),jsonb_build_object('kind','revoke_employee','invite',code));
  begin
    perform private.post_voice_transaction(staff,tenant,k,sale);
    raise exception 'Revoked receipt lookup';
  exception when insufficient_privilege then null; end;
  set local role authenticated;
  if public.customer_balance(buyer) is not null then raise exception 'Revoked balance'; end if;
end;
$$;
rollback;
\echo 'Employee permissions, pricing, tenant isolation, overrides and retries passed'
