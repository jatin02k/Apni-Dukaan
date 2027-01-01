begin;
select shop_id as shop, user_id as actor from public.shop_memberships where user_id='00000000-0000-4000-8000-000000000001' \gset
select id as other from public.products where shop_id<>:'shop' \gset
select set_config('test.shop', :'shop', true) as s, set_config('test.other', :'other', true) as o \gset
set local role kirana_app;
do $$
declare
  shop uuid := current_setting('test.shop');
  actor uuid := '00000000-0000-4000-8000-000000000001';
  product uuid;
  customer uuid;
  sale_key uuid := gen_random_uuid();
  receipt uuid;
  sale jsonb;
  line jsonb;
begin
  if has_function_privilege('authenticated','private.post_transaction(uuid,uuid,uuid,jsonb)','execute')
    or has_function_privilege('anon','private.post_transaction(uuid,uuid,uuid,jsonb)','execute')
    or has_table_privilege(current_user,'public.sales','SELECT,INSERT,UPDATE,DELETE') then
    raise exception 'Excess privilege';
  end if;
  begin
    perform private.post_transaction('00000000-0000-4000-8000-000000000002',shop,gen_random_uuid(),
      '{"kind":"expense","description":"Delivery","total":"100"}');
    raise exception 'Unauthorized actor accepted';
  exception when insufficient_privilege then null; end;
  product := private.post_transaction(actor,shop,gen_random_uuid(),
    '{"kind":"product","name":"Sugar","count":"5","unit":"kg","price":"1500","threshold":"2"}');
  customer := private.post_transaction(actor,shop,gen_random_uuid(),'{"kind":"customer","name":"Kavita"}');
  line := jsonb_build_object('product',product,'quantity','1','price','1000');
  perform private.post_transaction(actor,shop,gen_random_uuid(),jsonb_build_object(
    'kind','purchase','total','2000','lines',jsonb_build_array(line,line)));
  begin
    perform private.post_transaction(actor,shop,gen_random_uuid(),jsonb_build_object(
      'kind','purchase','total','2000','lines',jsonb_build_array(line,line || jsonb_build_object('product',current_setting('test.other')))));
    raise exception 'Cross-shop product accepted';
  exception when raise_exception then if sqlerrm<>'Unknown product' then raise; end if; end;
  line := line || '{"quantity":"2.5","price":"1500"}'::jsonb;
  sale := jsonb_build_object('kind','sale','lines',jsonb_build_array(line,line),'total','7500',
    'received','2500','settlement','partial','customer',customer,'expected','0');
  receipt := private.post_transaction(actor,shop,sale_key,sale);
  if private.post_transaction(actor,shop,sale_key,sale)<>receipt then raise exception 'Receipt mismatch'; end if;
  begin
    perform private.post_transaction(actor,shop,sale_key,sale || '{"received":"2000"}'::jsonb);
    raise exception 'Key reuse allowed';
  exception when raise_exception then if sqlerrm<>'Submission changed' then raise; end if; end;
  begin
    perform private.post_transaction(actor,shop,gen_random_uuid(),sale);
    raise exception 'Oversold';
  exception when raise_exception then if sqlerrm<>'Insufficient stock' then raise; end if; end;
  perform private.post_transaction(actor,shop,gen_random_uuid(),
    jsonb_build_object('kind','repayment','customer',customer,'total','2000','expected','5000'));
  begin
    perform private.post_transaction(actor,shop,gen_random_uuid(),
      jsonb_build_object('kind','repayment','customer',customer,'total','3001','expected','3000'));
    raise exception 'Excess payment accepted';
  exception when raise_exception then if sqlerrm<>'Excess repayment' then raise; end if; end;
  perform private.post_transaction(actor,shop,gen_random_uuid(),'{"kind":"expense","total":"700","description":"Delivery"}');
  perform set_config('test.product',product::text,true);
  perform set_config('test.customer',customer::text,true);
end;
$$;
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}';
do $$
declare
  snap jsonb := public.shop_snapshot();
  p uuid := current_setting('test.product');
  c uuid := current_setting('test.customer');
begin
  if (select sum(quantity_delta) from public.inventory_movements where product_id=p) <> 2
    or (select count(*) from public.inventory_movements where product_id=p) <> 3
    or (select sum(delta_paise) from public.customer_ledger_entries where customer_id=c) <> 3000
    or (select selling_price_paise from public.products where id=p) <> 1500
    or jsonb_array_length(public.shop_activity(product_filter=>p))<>3
    or jsonb_array_length(public.shop_activity(customer_filter=>c))<>2
    or jsonb_array_length(snap->'entries')<>11
    or jsonb_array_length(snap->'products')<>2
    or snap->'totals' is distinct from '{"sales":"15000","received":"5000","purchases":"4000","expenses":"1400","credit":"10000","repayments":"4000"}'::jsonb
    then raise exception 'Ledger or dashboard does not reconcile'; end if;
end;
$$;
reset role;
set local role kirana_app;
do $$
declare
  shop uuid := current_setting('test.shop');
  actor uuid := '00000000-0000-4000-8000-000000000001';
  p uuid := current_setting('test.product');
  c uuid := current_setting('test.customer');
  adjust jsonb := jsonb_build_object('kind','adjustment','product',p,'count','1','expected','2','reason','Damaged');
begin
  perform private.post_transaction(actor,shop,gen_random_uuid(),adjust);
  begin
    perform private.post_transaction(actor,shop,gen_random_uuid(),adjust);
    raise exception 'Stale adjustment allowed';
  exception when raise_exception then if sqlerrm<>'Stock changed' then raise; end if; end;
  perform private.post_transaction(actor,shop,gen_random_uuid(),
    jsonb_build_object('kind','repayment','customer',c,'total','3000','expected','3000'));
end;
$$;
reset role;
do $$
begin
  if (select sum(quantity_delta) from public.inventory_movements where product_id=current_setting('test.product')::uuid) <> 1
    or (select sum(delta_paise) from public.customer_ledger_entries where customer_id=current_setting('test.customer')::uuid) <> 0
    or (select count(*) from public.idempotency_records)<>18 then raise exception 'Final balance or receipt mismatch'; end if;
end;
$$;
-- A failure in the credit ledger happens after inserting the sale and movements.
-- Force this final write to fail and check that the complete command rolls back.
create function pg_temp.fail_debt() returns trigger language plpgsql as $$
begin
  raise exception 'Forced ledger failure';
end;
$$;
create trigger test_failure before insert on public.customer_ledger_entries
  for each row execute function pg_temp.fail_debt();
set local role kirana_app;
do $$
declare
  shop uuid := current_setting('test.shop');
  actor uuid := '00000000-0000-4000-8000-000000000001';
  line jsonb := jsonb_build_object('product',current_setting('test.product'),'quantity','0.5','price','15');
  purchase jsonb := jsonb_build_object('kind','purchase','lines',jsonb_build_array(line,line),
    'supplier','Local supplier','reference','123','total','16');
begin
  begin
    perform private.post_transaction(actor,shop,gen_random_uuid(),jsonb_build_object(
      'kind','sale','received','0','settlement','credit','expected','0','total','8',
      'customer',current_setting('test.customer'),'lines',jsonb_build_array(line || '{"listedPrice":"1500","overrideReason":"Test price"}'::jsonb)));
    raise exception 'Missing test failure';
  exception when raise_exception then if sqlerrm<>'Forced ledger failure' then raise; end if; end;
  perform private.post_transaction(actor,shop,gen_random_uuid(),purchase);
  begin
    perform private.post_transaction(actor,shop,gen_random_uuid(),purchase);
    raise exception 'Duplicate supplier bill accepted';
  exception when raise_exception then if sqlerrm<>'Duplicate bill' then raise; end if; end;
end;
$$;
reset role;
do $$
begin
  if (select count(*) from public.idempotency_records)<>19
    or (select count(*) from public.sales)<>3
    or (select count(*) from public.activity_events)<>19
    or (select sum(quantity_delta) from public.inventory_movements where product_id=current_setting('test.product')::uuid)<>2
    or (select count(*) from public.purchase_items where amount_paise=8)<>2 then
    raise exception 'Rounding, late rollback or duplicate bill failed';
  end if;
end;
$$;
rollback;
\echo 'Manual transactions, duplicate receipts, balances and isolation passed'

-- A fully unpaid sale increases only the selected customer's opening balance.
begin;
select set_config('test.shop', :'shop', true) as active_shop \gset
set local role kirana_app;
do $$
declare
  actor uuid := '00000000-0000-4000-8000-000000000001';
  shop uuid := current_setting('test.shop');
  customer uuid;
  product uuid;
  sale jsonb;
begin
  customer := private.post_transaction(actor,shop,gen_random_uuid(),
    '{"kind":"customer","name":"Kavita","opening":"200","reason":"Prior balance"}');
  product := private.post_transaction(actor,shop,gen_random_uuid(),
    '{"kind":"product","name":"Tea 100 g","price":"3000","count":"1","unit":"pack"}');
  sale := jsonb_build_object('kind','sale','total','3000','received','0','settlement','credit',
    'expected','200','lines',jsonb_build_array(jsonb_build_object('product',product,'quantity','1','price','3000')));
  begin
    perform private.post_transaction(actor,shop,gen_random_uuid(),sale);
    raise exception 'Missing credit customer accepted';
  exception when raise_exception then if sqlerrm<>'Unknown customer' then raise; end if; end;
  perform private.post_transaction(actor,shop,gen_random_uuid(),sale || jsonb_build_object('customer',customer));
  perform set_config('test.debtor',customer::text,true);
end;
$$;
reset role;
do $$
begin
  if (select sum(delta_paise) from public.customer_ledger_entries
      where customer_id=current_setting('test.debtor')::uuid)<>3200 then
    raise exception 'Full credit sale and opening debt did not reconcile';
  end if;
end;
$$;
rollback;
