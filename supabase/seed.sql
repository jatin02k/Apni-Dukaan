-- Local fixtures only. Neither synthetic identity has a password or a login provider.
-- Two independent shops run the same reconciliation example at different prices.
do $$
declare
  n integer;
  owner_id uuid;
  shop uuid;
  product uuid;
  customer uuid;
  opening uuid;
  purchase uuid;
  sale uuid;
  repayment uuid;
  expense uuid;
begin
  for n in 1..2 loop
    owner_id := ('00000000-0000-4000-8000-00000000000' || n)::uuid;
    if exists (select from auth.users where id = owner_id) then
      continue;
    end if;
    insert into auth.users (id, email, aud, role, created_at, updated_at)
      values (owner_id, 'fixture-' || n || '@example.invalid', 'authenticated', 'authenticated', now(), now());
    insert into public.shops(name) values (case n when 1 then 'Sharma Kirana' else 'Joshi Stores' end)
      returning id into shop;
    insert into public.shop_memberships(shop_id,user_id) values (shop,owner_id);
    insert into public.products(shop_id,name,unit,selling_price_paise,low_stock_threshold)
      values (shop,'Tea 50 g','pack',1500*n,2) returning id into product;
    insert into public.customers(shop_id,name) values (shop,'Kavita') returning id into customer;
    insert into public.activity_events(shop_id,actor_id,kind) values (shop,owner_id,'opening_stock') returning id into opening;
    insert into public.activity_events(shop_id,actor_id,kind) values (shop,owner_id,'purchase') returning id into purchase;
    insert into public.activity_events(shop_id,actor_id,kind) values (shop,owner_id,'sale') returning id into sale;
    insert into public.activity_events(shop_id,actor_id,kind) values (shop,owner_id,'repayment') returning id into repayment;
    insert into public.activity_events(shop_id,actor_id,kind) values (shop,owner_id,'expense') returning id into expense;
    insert into public.purchases(id,shop_id,total_paise,supplier) values (purchase,shop,2000*n,'Local wholesaler');
    insert into public.purchase_items(shop_id,purchase_id,line_number,product_id,product_label,unit,quantity,unit_price_paise)
      values (shop,purchase,1,product,'Tea 50 g','pack',2,1000*n);
    insert into public.sales(id,shop_id,customer_id,total_paise,received_paise)
      values (sale,shop,customer,7500*n,2500*n);
    insert into public.sale_items(shop_id,sale_id,line_number,product_id,product_label,unit,quantity,unit_price_paise)
      values (shop,sale,1,product,'Tea 50 g','pack',5,1500*n);
    insert into public.inventory_movements(shop_id,event_id,product_id,unit,kind,quantity_delta)
      values (shop,opening,product,'pack','opening_stock',5),
             (shop,purchase,product,'pack','purchase',2),
             (shop,sale,product,'pack','sale',-5);
    insert into public.repayments(id,shop_id,customer_id,amount_paise) values (repayment,shop,customer,2000*n);
    insert into public.customer_ledger_entries(shop_id,event_id,kind,customer_id,delta_paise)
      values (shop,sale,'sale',customer,5000*n), (shop,repayment,'repayment',customer,-2000*n);
    insert into public.expenses(id,shop_id,description,amount_paise) values (expense,shop,'Delivery',700*n);
    insert into public.idempotency_records(shop_id,actor_id,event_id,submission_key,fingerprint)
      select shop,owner_id,id,gen_random_uuid(),'fixture-' || id from public.activity_events where shop_id = shop;
  end loop;
end;
$$;
