begin;
do $$
declare
  owner_id uuid := '00000000-0000-4000-8000-000000000001';
  shop uuid := (select shop_id from public.shop_memberships where user_id=owner_id);
  other uuid := (select shop_id from public.shop_memberships where user_id<>owner_id limit 1);
  staff uuid := gen_random_uuid();
  email text := 'staff@example.invalid';
  invite jsonb := '{"kind":"invite","email":"staff@example.invalid","name":"Meena"}';
  key uuid := gen_random_uuid();
  code uuid;
  sale uuid := (select id from public.sales where shop_id=shop);
  item uuid := (select id from public.products where shop_id=shop);
  repayment uuid := (select id from public.repayments where shop_id=shop);
  purchase uuid := (select id from public.purchases where shop_id=shop);
  expense uuid;
  earlier uuid := gen_random_uuid();
  adjustment uuid;
  receipt uuid;
  payload jsonb;
  data jsonb;
  customer uuid;
begin
  insert into auth.users(id,email) values(staff,email);
  insert into public.activity_events(id,shop_id,actor_id,kind,posted_at)
    values(earlier,shop,owner_id,'expense',now()-interval '2 days');
  insert into public.expenses(id,shop_id,description,amount_paise) values(earlier,shop,'Old delivery',100);
  if has_function_privilege('authenticated','private.join_shop(uuid,text,uuid,uuid)','execute')
    or has_function_privilege('anon','private.pending_invitations(text)','execute')
    or has_function_privilege('kirana_app','private.post_owner_action(uuid,uuid,uuid,jsonb)','execute')
    or has_table_privilege('authenticated','public.employee_invitations','insert,update,delete')
    or not (select relrowsecurity from pg_class where oid='public.employee_invitations'::regclass)
  then raise exception 'Invitation privileges'; end if;

  set local role kirana_app;
  code := private.post_transaction(owner_id,shop,key,invite);
  if private.post_transaction(owner_id,shop,key,invite)<>code
    or jsonb_array_length(private.pending_invitations(email))<>1
    or private.pending_invitations('wrong@example.invalid')<>'[]' then raise exception 'Invite retry or disclosure'; end if;
  begin
    perform private.join_shop(staff,'wrong@example.invalid',shop,code);
    raise exception 'Wrong email joined';
  exception when insufficient_privilege then null; end;
  begin
    perform private.join_shop(staff,email,other,code);
    raise exception 'Wrong shop joined';
  exception when insufficient_privilege then null; end;
  perform private.post_transaction(owner_id,shop,gen_random_uuid(),jsonb_build_object('kind','cancel_invite','invite',code));
  begin
    perform private.join_shop(staff,email,shop,code);
    raise exception 'Cancelled invite joined';
  exception when insufficient_privilege then null; end;
  code := private.post_transaction(owner_id,shop,gen_random_uuid(),invite);
  reset role;
  update public.employee_invitations set expires_at=now()-interval '1 minute' where id=code;
  set local role kirana_app;
  begin
    perform private.join_shop(staff,email,shop,code);
    raise exception 'Expired invitation joined';
  exception when insufficient_privilege then null; end;
  perform private.post_transaction(owner_id,shop,gen_random_uuid(),jsonb_build_object('kind','cancel_invite','invite',code));
  code := private.post_transaction(owner_id,shop,gen_random_uuid(),invite);
  perform private.join_shop(staff,email,shop,code);
  perform private.join_shop(staff,email,shop,code);
  foreach payload in array array[invite,
      '{"kind":"product"}'::jsonb,'{"kind":"edit_product"}'::jsonb,'{"kind":"adjustment"}'::jsonb,
      '{"kind":"expense"}'::jsonb,'{"kind":"purchase"}'::jsonb,'{"kind":"opening_debt"}'::jsonb,
      '{"kind":"customer","name":"New","opening":"100","reason":"old"}'::jsonb,
      jsonb_build_object('kind','revoke_employee','invite',code),
      jsonb_build_object('kind','cancel_invite','invite',code),
      jsonb_build_object('kind','reversal','original',sale,'reason','Wrong sale')] loop
    begin
      perform private.post_transaction(staff,shop,gen_random_uuid(),payload);
      raise exception 'Employee owner action';
    exception when insufficient_privilege then null; end;
  end loop;
  begin
    perform private.post_transaction(staff,other,gen_random_uuid(),invite);
    raise exception 'Wrong tenant';
  exception when insufficient_privilege then null; end;
  begin
    perform private.post_transaction(owner_id,shop,gen_random_uuid(),jsonb_build_object('kind','reversal',
      'original',(select null::uuid),'reason','No original'));
    raise exception 'Missing original';
  exception when raise_exception then if sqlerrm<>'Cannot reverse entry' then raise; end if; end;
  expense:=private.post_voice_transaction(owner_id,shop,gen_random_uuid(),
    '{"kind":"expense","description":"Cart hire","total":"650"}');
  payload:=jsonb_build_object('kind','edit_product','product',item,'name','Premium tea','threshold','0','price','1700','revision',0);
  perform private.post_transaction(owner_id,shop,gen_random_uuid(),payload);
  begin
    perform private.post_transaction(owner_id,shop,gen_random_uuid(),payload);
    raise exception 'Stale edit allowed';
  exception when raise_exception then if sqlerrm<>'Product changed' then raise; end if; end;
  perform private.post_transaction(staff,shop,gen_random_uuid(),
    '{"kind":"customer","name":"Uma","phone":"1234567890"}');
  set local role authenticated;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated','is_anonymous',false)::text,true);
  data:=public.shop_snapshot();
  if data->'totals' is distinct from 'null'::jsonb or data->'team'<>'[]' or data->>'shop'<>shop::text
    or jsonb_array_length(data->'entries')<>2 or exists(select from public.activity_events where actor_id<>staff)
    or exists(select from public.sales) or exists(select from public.purchase_items)
    or exists(select from public.expenses) or exists(select from public.customers) or exists(select from public.employee_invitations)
    or exists(select from public.inventory_movements) or exists(select from public.customer_ledger_entries)
    or data#>>'{products,0,stock}' is distinct from '2'
    or data#>>'{customers,0,balance}' is not null or exists(select from private.current_balances() where not inventory)
    or public.customer_balance((data#>>'{customers,0,id}')::uuid)->>'balance' is distinct from '3000'
    or data#>>'{customers,1,phone}' is distinct from '•••• 7890'
    or public.onboard_shop('Forged owner')<>shop
    or public.shop_history(actor_filter=>owner_id)<>'[]'
  then raise exception 'Employee read boundary'; end if;
  begin
    delete from public.activity_events;
    raise exception 'Audit removal';
  exception when insufficient_privilege then null; end;
  reset role;
  begin
    update public.customer_ledger_entries set delta_paise=0;
    raise exception 'Credit edit';
  exception when sqlstate '55000' then null; end;
  set local role kirana_app;
  foreach payload in array array[
    jsonb_build_object('kind','reversal','original',sale,'reason',' '),
    jsonb_build_object('kind','reversal','original',sale,'reason','Already repaid'),
    jsonb_build_object('kind','reversal','original',code,'reason','Invalid kind')] loop
    begin
      perform private.post_transaction(owner_id,shop,gen_random_uuid(),payload);
      raise exception 'Invalid reversal';
    exception when raise_exception then
      if sqlerrm not in ('Reason required','Negative udhar','Cannot reverse entry') then raise; end if;
    end;
  end loop;
  perform private.post_transaction(owner_id,shop,gen_random_uuid(),jsonb_build_object('kind','reversal','original',repayment,'reason','Wrong account'));
  key:=gen_random_uuid();
  payload:=jsonb_build_object('kind','reversal','original',sale,'reason','Wrong sale');
  receipt:=private.post_transaction(owner_id,shop,key,payload);
  if private.post_transaction(owner_id,shop,key,payload)<>receipt then raise exception 'Duplicate reversal'; end if;
  foreach payload in array array[payload,payload||jsonb_build_object('original',receipt)] loop
    begin
      perform private.post_transaction(owner_id,shop,gen_random_uuid(),payload);
      raise exception 'Double reversal';
    exception when raise_exception then if sqlerrm<>'Cannot reverse entry' then raise; end if; end;
  end loop;
  perform private.post_transaction(owner_id,shop,gen_random_uuid(),jsonb_build_object('kind','reversal','original',purchase,'reason','Wrong quantity'));
  perform private.post_transaction(owner_id,shop,gen_random_uuid(),jsonb_build_object('kind','reversal','original',expense,'reason','Wrong expense'));
  customer:=private.post_transaction(owner_id,shop,gen_random_uuid(),'{"kind":"customer","name":"Prem","opening":"50","reason":"Old debt"}');
  perform private.post_transaction(owner_id,shop,gen_random_uuid(),jsonb_build_object('kind','reversal','original',customer,'reason','Wrong opening'));
  perform private.post_transaction(owner_id,shop,gen_random_uuid(),jsonb_build_object('kind','opening_debt','customer',customer,'opening','60','reason','New count'));
  perform private.post_transaction(owner_id,shop,gen_random_uuid(),jsonb_build_object('kind','revoke_employee','invite',code));
  begin
    perform private.post_voice_transaction(staff,shop,gen_random_uuid(),'{"kind":"expense","description":"Test","total":"1"}');
    raise exception 'Revoked voice post';
  exception when insufficient_privilege then null; end;
  begin
    perform private.join_shop(staff,email,shop,code);
    raise exception 'Revoked invite reused';
  exception when insufficient_privilege then null; end;
  set local role authenticated;
  if exists(select from public.shops) or exists(select from public.products)
    or exists(select from public.activity_events) or public.shop_snapshot()->>'shop' is not null
  then raise exception 'Revoked access'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','is_anonymous',false)::text,true);
  data:=public.shop_snapshot();
  if (select sum(delta_paise) from public.customer_ledger_entries)<>60
    or (select sum(quantity_delta) from public.inventory_movements)<>5
    or data->'totals' <> '{"sales":"0","received":"0","purchases":"0","repayments":"0","expenses":"700","credit":"0"}'
    or (select count(*) from public.activity_events where kind='employee_joined')<>1
    or public.shop_history(actor_filter=>owner_id,kind_filter=>'expense',source_filter=>'voice',
        day_filter=>(data->>'today')::date,search_filter=>'CART')#>>'{0,actorName}' is distinct from 'Owner'
    or public.shop_history(kind_filter=>'udhar')#>>'{0,reversedBy}' is distinct from receipt::text
    or public.shop_history(kind_filter=>'opening_stock')#>>'{0,name}' is distinct from 'Tea 50 g'
  then raise exception 'Audit reconciliation'; end if;
  set local role kirana_app;
  -- A new invitation reactivates the same actor without changing older display labels.
  code:=private.post_transaction(owner_id,shop,gen_random_uuid(),invite||'{"name":"Meena S"}'::jsonb);
  perform private.join_shop(staff,email,shop,code);
  perform private.post_transaction(staff,shop,gen_random_uuid(),'{"kind":"customer","name":"Raj"}');
  adjustment:=private.post_transaction(owner_id,shop,gen_random_uuid(),jsonb_build_object('kind','adjustment',
    'product',item,'count','0','expected','5','reason','Count'));
  perform private.post_transaction(owner_id,shop,gen_random_uuid(),jsonb_build_object('kind','reversal','original',adjustment,'reason','Recount'));
  perform private.post_transaction(owner_id,shop,gen_random_uuid(),jsonb_build_object('kind','reversal','original',earlier,'reason','Old duplicate'));
  set local role authenticated;
  if public.shop_snapshot()#>>'{totals,expenses}' is distinct from '600'
    or (select sum(quantity_delta) from public.inventory_movements)<>5
    or (select actor_name from public.activity_events where actor_id=staff and details->>'name'='Uma') is distinct from 'Meena'
    or (select actor_name from public.activity_events where id=expense) is distinct from 'Owner'
    or (select actor_name from public.activity_events where actor_id=staff and kind='customer_created' and details->>'name'='Raj') is distinct from 'Meena S'
    then raise exception 'Historical label, adjustment or posting day reversal'; end if;
end;
$$;
rollback;
\echo 'Employee lifecycle, scoped reads, protected commands, immutable history and reversal reconciliation passed'
