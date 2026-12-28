-- The application connects through the pooler as kirana_app. Provision its
-- password outside migration history. Only the private posting command is callable.
create role kirana_app login noinherit;
create role kirana_writer nologin noinherit;
grant kirana_writer to current_user;
grant usage on schema private to kirana_app, kirana_writer;
grant create on schema private to kirana_writer;
grant usage on schema public to kirana_writer;

alter type public.event_kind add value 'customer_created';

grant select (shop_id,user_id) on public.shop_memberships to kirana_writer;
create policy posting_membership on public.shop_memberships for select to kirana_writer
  using (user_id = current_setting('kirana.actor', true)::uuid);

-- Set the shop context only after checking the actor's membership.
do $$
declare
  t text;
  scope text := 'shop_id = current_setting(''kirana.shop'', true)::uuid';
begin
  foreach t in array array['products','customers','activity_events','idempotency_records',
    'purchases','purchase_items','sales','sale_items','inventory_movements',
    'repayments','customer_ledger_entries','expenses']
  loop
    execute format('grant insert on public.%I to kirana_writer', t);
    execute format('create policy posting_insert on public.%I for insert to kirana_writer with check (%s)',t,scope);
    if t in ('products','customers','inventory_movements','customer_ledger_entries',
             'idempotency_records','purchases','activity_events') then
      execute format('grant select on public.%I to kirana_writer', t);
      execute format('create policy posting_read on public.%I for select to kirana_writer using (%s)',t,scope);
    end if;
    -- PostgreSQL requires UPDATE privileges for row locks. No row may be changed.
    if t in ('products','customers') then
      execute format('grant update (id) on public.%I to kirana_writer',t);
      execute format('create policy posting_lock on public.%I for update to kirana_writer using (%s) with check (false)',t,scope);
    end if;
  end loop;
end;
$$;

create index purchase_reference on public.purchases (shop_id,lower(supplier),lower(bill_reference))
  where bill_reference is not null;

-- Money is submitted as integer paise strings. Quantities are exact decimal strings.
-- One immutable event ID is the receipt, including for explicit catalog creation.
create function private.post_transaction(
  p_actor uuid, p_shop uuid, p_key uuid, p_body jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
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

  insert into public.activity_events(id,shop_id,actor_id,kind,reason,posted_at)
    values(event,p_shop,p_actor,kind,reason,clock_timestamp());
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
revoke all on function private.post_transaction(uuid,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function private.post_transaction(uuid,uuid,uuid,jsonb) to kirana_app;
alter function private.post_transaction(uuid,uuid,uuid,jsonb) owner to kirana_writer;
revoke create on schema private from kirana_writer;
revoke kirana_writer from current_user;

-- Read through the signed-in user's RLS session. Return exact numbers as text.
create function public.shop_activity(
  page_offset integer default 0, day_filter date default null, kind_filter text default null,
  product_filter uuid default null, customer_filter uuid default null
) returns jsonb language sql stable security invoker set search_path='' as $$
  with events as (
    select * from public.activity_events a
    where (day_filter is null or (a.posted_at at time zone 'Asia/Kolkata')::date=day_filter)
      and (kind_filter is null or a.kind::text=kind_filter)
      and (product_filter is null or (a.id=product_filter and a.kind='opening_stock')
        or exists (select from public.inventory_movements m where m.event_id=a.id and m.product_id=product_filter))
      and (customer_filter is null or exists (select from public.customer_ledger_entries d
        where d.event_id=a.id and d.customer_id=customer_filter))
    order by a.posted_at desc,a.id desc limit 21 offset greatest(page_offset,0)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',e.id,'kind',e.kind,'at',e.posted_at,'actor',e.actor_id,'source',e.source,
    'reason',e.reason,'name',coalesce(x.description,b.supplier,c.name,p.name),
    'reference',b.bill_reference,'total',coalesce(s.total_paise,b.total_paise,x.amount_paise,r.amount_paise,d.delta_paise)::text,
    'received',s.received_paise::text,'debt',d.delta_paise::text,'phone',c.phone,
    'quantity',coalesce(m.quantity_delta,case when e.kind='opening_stock' then 0 end)::text,
    'unit',p.unit,
    'lines',coalesce((select jsonb_agg(jsonb_build_object('name',l.product_label,'unit',l.unit,
       'quantity',l.quantity::text,'price',l.unit_price_paise::text,'amount',l.amount_paise::text)
       order by l.line_number) from (
         select line_number,product_label,unit,quantity,unit_price_paise,amount_paise from public.purchase_items where purchase_id=e.id and shop_id=e.shop_id
         union all
         select line_number,product_label,unit,quantity,unit_price_paise,amount_paise from public.sale_items where sale_id=e.id and shop_id=e.shop_id
       ) l),'[]'::jsonb)
  ) order by e.posted_at desc,e.id desc),'[]'::jsonb)
  from events e
  left join public.sales s on s.id=e.id
  left join public.purchases b on b.id=e.id
  left join public.repayments r on r.id=e.id
  left join public.expenses x on x.id=e.id
  left join public.customer_ledger_entries d on d.event_id=e.id and d.shop_id=e.shop_id
  left join public.customers c on c.id=coalesce(d.customer_id,e.id)
  left join public.inventory_movements m on m.event_id=e.id and m.shop_id=e.shop_id
    and (e.kind in ('stock_correction','opening_stock') or m.product_id=product_filter)
  left join public.products p on p.id=coalesce(m.product_id,e.id);
$$;
revoke all on function public.shop_activity(integer,date,text,uuid,uuid) from public,anon;
grant execute on function public.shop_activity(integer,date,text,uuid,uuid) to authenticated;

create function public.shop_snapshot() returns jsonb
language sql stable security invoker set search_path='' as $$
  with today as (select (now() at time zone 'Asia/Kolkata')::date as day),
  totals as (
    select coalesce(sum(s.total_paise),0)::text sales, coalesce(sum(s.received_paise),0)::text received,
      coalesce(sum(s.total_paise-s.received_paise),0)::text credit, coalesce(sum(b.total_paise),0)::text purchases,
      coalesce(sum(x.amount_paise),0)::text expenses, coalesce(sum(r.amount_paise),0)::text repayments
    from public.activity_events a cross join today
    left join public.sales s on s.id=a.id left join public.purchases b on b.id=a.id
    left join public.expenses x on x.id=a.id left join public.repayments r on r.id=a.id
    where a.posted_at >= (today.day::timestamp at time zone 'Asia/Kolkata')
      and a.posted_at < ((today.day+1)::timestamp at time zone 'Asia/Kolkata')
  )
  select jsonb_build_object('shop', (select id from public.shops),'today',today.day,
    'totals',to_jsonb(totals),'entries', public.shop_activity(),
    'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'unit',p.unit,
      'price',p.selling_price_paise::text,'threshold',p.low_stock_threshold::text,
      'stock',coalesce(m.stock,0)::text) order by p.name,p.id)
      from public.products p left join (select product_id,sum(quantity_delta) stock
        from public.inventory_movements group by product_id) m on m.product_id=p.id),'[]'::jsonb),
    'customers',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,
      'balance',coalesce(d.balance,0)::text) order by c.name,c.id)
      from public.customers c left join (select customer_id,sum(delta_paise) balance
        from public.customer_ledger_entries group by customer_id) d on d.customer_id=c.id),'[]'::jsonb)
  ) from today cross join totals;
$$;
revoke all on function public.shop_snapshot() from public,anon;
grant execute on function public.shop_snapshot() to authenticated;
