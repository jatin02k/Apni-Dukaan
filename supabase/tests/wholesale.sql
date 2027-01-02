begin;
do $$
declare
  owner_id uuid := '00000000-0000-4000-8000-000000000001';
  tenant uuid := (select shop_id from public.shop_memberships where user_id=owner_id);
  other uuid := (select user_id from public.shop_memberships where shop_id<>tenant limit 1);
  staff uuid := gen_random_uuid();
  code uuid;
  bag uuid;
  loose uuid;
  receipt uuid;
  k uuid := gen_random_uuid();
  sale jsonb;
  patch jsonb;
  data jsonb;
begin
  if has_column_privilege('authenticated','public.products','purchase_price_paise','select')
    or has_function_privilege('anon','private.counter_products()','execute')
    or has_function_privilege('kirana_app','private.counter_products()','execute')
    or has_schema_privilege('kirana_writer','private','create')
    then raise exception 'Unexpected catalogue privileges'; end if;
  insert into auth.users(id,email) values(staff,'counter@example.invalid');
  set local role kirana_app;
  code:=private.post_transaction(owner_id,tenant,gen_random_uuid(),
    '{"kind":"invite","name":"Dev","email":"counter@example.invalid"}');
  perform private.join_shop(staff,'counter@example.invalid',tenant,code);
  bag:=private.post_transaction(owner_id,tenant,gen_random_uuid(),
    '{"kind":"product","name":"Rice","unit":"pack","packSize":"30 kg","purchasePrice":"119900","price":"150000","count":"3"}');
  loose:=private.post_transaction(owner_id,tenant,gen_random_uuid(),
    '{"kind":"product","name":"Rice","unit":"kg","price":"6000","count":"10.5"}');
  begin
    perform private.post_transaction(owner_id,tenant,gen_random_uuid(),
      '{"kind":"product","name":"Invalid","unit":"kg","packSize":"30 kg","count":"1"}');
    raise exception 'Accepted loose pack size';
  exception when check_violation then null; end;
  begin
    perform private.post_transaction(owner_id,tenant,gen_random_uuid(),
      '{"kind":"product","name":"Invalid","unit":"pack","packSize":"0 kg","count":"1"}');
    raise exception 'Accepted zero size';
  exception when check_violation then null; end;
  patch:=jsonb_build_object('kind','edit_product','product',bag,'name','Rice','packSize','30 kg',
    'revision',0,'price','150000','purchasePrice','120000');
  begin
    perform private.post_transaction(staff,tenant,gen_random_uuid(),patch);
    raise exception 'Staff edited purchase price';
  exception when insufficient_privilege then null; end;
  begin
    perform private.post_transaction(owner_id,tenant,gen_random_uuid(),patch||'{"packSize":"20 kg"}');
    raise exception 'Changed size of existing stock';
  exception when raise_exception then if sqlerrm<>'Pack already used' then raise; end if; end;
  perform private.post_transaction(owner_id,tenant,gen_random_uuid(),patch);
  sale:=jsonb_build_object('kind','sale','total','151500','received','151500','settlement','paid',
    'lines',jsonb_build_array(
      jsonb_build_object('product',bag,'price','150000','listedPrice','150000','quantity','1','packSize','30 kg'),
      jsonb_build_object('product',loose,'price','6000','listedPrice','6000','quantity','0.25')));
  begin
    perform private.post_transaction(staff,tenant,k,jsonb_set(sale,'{lines,0,quantity}','"0.5"'));
    raise exception 'Sold a fraction of a bag';
  exception when raise_exception then if sqlerrm<>'Invalid items' then raise; end if; end;
  begin
    perform private.post_transaction(staff,tenant,k,jsonb_set(sale,'{lines,0,packSize}','"20 kg"'));
    raise exception 'Accepted stale size';
  exception when raise_exception then if sqlerrm<>'Product changed' then raise; end if; end;
  receipt:=private.post_transaction(staff,tenant,k,sale);
  if private.post_transaction(staff,tenant,k,sale)<>receipt then raise exception 'Duplicate receipt'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated','is_anonymous',false)::text,true);
  data:=public.shop_snapshot();
  if not (data->'products' @> jsonb_build_array(jsonb_build_object('id',bag,'name','Rice · 30 kg','purchasePrice',null)))
    or exists(select from private.counter_products() where purchase_price is not null)
    or exists(select from public.activity_events where details ? 'purchasePrice')
    or (select count(*) from private.counter_products() where product_id in (bag,loose) and frequent is not null)<>2
    then raise exception 'Employee pricing or frequency leak/error'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',other,'role','authenticated','is_anonymous',false)::text,true);
  if exists(select from private.counter_products() where product_id in (bag,loose)) then raise exception 'Cross-shop lookup'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','is_anonymous',false)::text,true);
  if not exists(select from private.counter_products() where product_id=bag and purchase_price=120000)
    or not exists(select from public.activity_events where kind='product_updated'
      and details @> '{"previousPurchasePrice":"119900","purchasePrice":"120000","packSize":"30 kg"}')
    or (select sum(quantity_delta) from public.inventory_movements where product_id=bag)<>2
    or (select sum(quantity_delta) from public.inventory_movements where product_id=loose)<>10.25
    then raise exception 'Cost history or stock mismatch'; end if;
  set local role kirana_app;
  perform private.post_transaction(owner_id,tenant,gen_random_uuid(),jsonb_build_object(
    'kind','reversal','original',receipt,'reason','Test return'));
  perform private.post_transaction(owner_id,tenant,gen_random_uuid(),jsonb_build_object(
    'kind','adjustment','product',bag,'count','0','expected','3','reason','Sold out'));
  begin
    perform private.post_transaction(owner_id,tenant,gen_random_uuid(),patch||'{"packSize":"20 kg","revision":1}');
    raise exception 'Changed size after stock went to zero';
  exception when raise_exception then if sqlerrm<>'Pack already used' then raise; end if; end;
  set local role authenticated;
  if exists(select from private.counter_products() where product_id in (bag,loose) and frequent is not null)
    then raise exception 'Reversed sale counted as frequent'; end if;
end;
$$;
rollback;
\echo 'Wholesale stocks, pack validation, price privacy, ranking and isolation passed'
