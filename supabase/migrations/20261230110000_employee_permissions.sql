-- Phase 5B. Keep receipt and manual/voice RPC signatures compatible.
-- Existing sale lines have no historical list price, so leave that field null.
alter table public.sale_items
  add column listed_paise bigint check (listed_paise>0),
  add column override_reason text,
  add check (case when listed_paise is null or listed_paise=unit_price_paise
    then override_reason is null else coalesce(override_reason ~ '[^[:space:]]' and length(override_reason)<=240,false) end);
-- Direct customer records are owner-only. Staff get names and masked suffixes
-- for matching, then the current balance of one selected customer.
create policy customer_privacy on public.customers as restrictive for select to authenticated
  using (shop_id in (select shop_id from public.shop_memberships where role='owner'));

grant kirana_writer to current_user with inherit true, set true;
grant create on schema private to kirana_writer;
create function private.customer_lookup(selected uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid := private.onboarding_owner(); tenant uuid;
begin
  if actor is null then return null; end if;
  perform set_config('kirana.actor',actor::text,true);
  select shop_id into tenant from public.shop_memberships where user_id=actor and revoked_at is null;
  if not found then return null; end if;
  perform set_config('kirana.shop',tenant::text,true);
  if selected is null then
    return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,
      'phone',case when length(phone)>4 then '•••• '||right(phone,4) end,'balance',null)
      order by name,id),'[]') from public.customers where shop_id=tenant);
  end if;
  return (select jsonb_build_object('shop',tenant,'balance',coalesce(sum(d.delta_paise),0)::text)
    from public.customers c left join public.customer_ledger_entries d on d.shop_id=c.shop_id and d.customer_id=c.id
    where c.id=selected and c.shop_id=tenant group by c.id);
end;
$$;
revoke all on function private.customer_lookup(uuid) from public,anon,authenticated;
grant execute on function private.customer_lookup(uuid) to authenticated;
alter function private.customer_lookup(uuid) owner to kirana_writer;
create function public.customer_balance(selected uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select case when selected is not null then private.customer_lookup(selected) end
$$;
revoke all on function public.customer_balance(uuid) from public,anon;
grant execute on function public.customer_balance(uuid) to authenticated;

-- Server-side quote check. A retry must reach the fingerprint comparison
-- even if the catalogue price has changed since the receipt was committed.
create function private.sale_prices(p_actor uuid,p_shop uuid,p_key uuid,p_products uuid[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform set_config('kirana.actor',p_actor::text,true);
  if not exists(select from public.shop_memberships where user_id=p_actor and shop_id=p_shop and revoked_at is null)
    then raise exception 'Membership required' using errcode='42501'; end if;
  perform set_config('kirana.shop',p_shop::text,true);
  if exists(select from public.idempotency_records where shop_id=p_shop and actor_id=p_actor and submission_key=p_key)
    then return jsonb_build_object('retry',true); end if;
  return jsonb_build_object('prices',(select coalesce(jsonb_object_agg(id,selling_price_paise::text),'{}')
    from public.products where shop_id=p_shop and id=any(p_products)));
end;
$$;
revoke all on function private.sale_prices(uuid,uuid,uuid,uuid[]) from public,anon,authenticated;
grant execute on function private.sale_prices(uuid,uuid,uuid,uuid[]) to kirana_app;
alter function private.sale_prices(uuid,uuid,uuid,uuid[]) owner to kirana_writer;

-- Operational balances
create or replace function private.current_balances()
returns table(entity uuid,inventory boolean,balance numeric,has_opening boolean)
language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid := private.onboarding_owner();
  tenant uuid;
begin
  if actor is null then return; end if;
  perform set_config('kirana.actor',actor::text,true);
  select shop_id into tenant from public.shop_memberships where user_id=actor and revoked_at is null;
  if not found then return; end if;
  perform set_config('kirana.shop',tenant::text,true);
  return query
    select m.product_id,true,sum(m.quantity_delta),false from public.inventory_movements m
      where m.shop_id=tenant group by m.product_id
    union all
    select d.customer_id,false,sum(d.delta_paise),
      bool_or(d.kind='opening_debt' and rev.id is null)
      from public.customer_ledger_entries d left join public.activity_events rev
        on rev.shop_id=d.shop_id and rev.original_id=d.event_id
      where d.shop_id=tenant and exists(select from public.shop_memberships
        where shop_id=tenant and user_id=actor and role='owner' and revoked_at is null) group by d.customer_id;
end;
$$;

create or replace function private.post_transaction_core(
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
  member_role text;
  actor_label text;
  metadata jsonb := '{}';
  prior_product public.products%rowtype;
  computed numeric := 0;
begin
  -- A revoke waits for in-flight posts. Later requests recheck the live membership.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Posting requires read committed' using errcode='0A000';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended(p_actor::text,0));
  perform set_config('kirana.actor',p_actor::text,true);
  select role,display_name into member_role,actor_label from public.shop_memberships
    where user_id=p_actor and shop_id=p_shop and revoked_at is null;
  if not found then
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

  if member_role='employee' and (op not in ('sale','customer','repayment')
      or (op='customer' and p_body ?| array['opening','reason'])) then
    raise exception 'Owner required' using errcode='42501';
  end if;

  if op in ('invite','cancel_invite','revoke_employee','reversal') then
    if member_role<>'owner' then raise exception 'Owner required' using errcode='42501'; end if;
    perform private.post_owner_action(p_shop,p_actor,event,p_body);
    insert into public.idempotency_records(shop_id,actor_id,submission_key,fingerprint,event_id)
      values(p_shop,p_actor,p_key,fingerprint_value,event);
    return event;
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
        if product.selling_price_paise is null then raise exception 'Price missing'; end if;
        -- Check each individual price, even when repeated lines average to list.
        if exists(select from jsonb_array_elements(p_body->'lines') l
          where (l->>'product')::uuid=item.id and
            case when (l->>'price')::bigint=product.selling_price_paise
              then l ? 'overrideReason' or (l ? 'listedPrice' and (l->>'listedPrice')::bigint is distinct from product.selling_price_paise)
              else member_role<>'owner' or (l->>'listedPrice')::bigint is distinct from product.selling_price_paise
                or not coalesce(jsonb_typeof(l->'overrideReason')='string'
                  and l->>'overrideReason' ~ '[^[:space:]]' and length(l->>'overrideReason')<=240,false)
            end) then raise exception 'Price changed'; end if;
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
  elsif op='edit_product' then
    kind := 'product_updated';
    select * into prior_product from public.products where shop_id=p_shop
      and id=(p_body->>'product')::uuid for no key update;
    if not found then raise exception 'Unknown product'; end if;
    if prior_product.revision is distinct from (p_body->>'revision')::integer then
      raise exception 'Product changed';
    end if;
    update public.products set initial_name=coalesce(initial_name,name), name=btrim(p_body->>'name'),
      low_stock_threshold=(p_body->>'threshold')::public.shop_quantity,
      selling_price_paise=(p_body->>'price')::bigint, revision=revision+1
      where shop_id=p_shop and id=prior_product.id returning * into product;
    if (prior_product.name,prior_product.selling_price_paise,prior_product.low_stock_threshold)
      is not distinct from (product.name,product.selling_price_paise,product.low_stock_threshold)
    then raise exception 'Product unchanged'; end if;
    metadata := jsonb_build_object('previousName',prior_product.name,
      'previousPrice',prior_product.selling_price_paise::text,
      'previousThreshold',prior_product.low_stock_threshold::text);
  elsif op='opening_debt' then
    kind := 'opening_debt';
    customer := (p_body->>'customer')::uuid;
    reason := btrim(p_body->>'reason');
    debt := (p_body->>'opening')::bigint;
    if debt is null or debt<=0 then raise exception 'Invalid amount'; end if;
    perform 1 from public.customers where shop_id=p_shop and id=customer for no key update;
    if not found then raise exception 'Unknown customer'; end if;
    if exists(select from public.customer_ledger_entries d where d.shop_id=p_shop
      and d.customer_id=customer and d.kind='opening_debt' and not exists(
        select from public.activity_events e where e.shop_id=p_shop and e.original_id=d.event_id))
    then raise exception 'Existing opening debt'; end if;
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

  if op in ('adjustment','product','edit_product') then
    metadata := metadata || jsonb_build_object('product',product.id,'name',product.name,
      'price',product.selling_price_paise::text,'threshold',product.low_stock_threshold::text,
      'count',p_body->>'count','expected',p_body->>'expected');
  end if;
  if customer is not null then
    metadata := metadata || jsonb_build_object('name',(select name from public.customers where id=customer and shop_id=p_shop));
  end if;
  insert into public.activity_events(id,shop_id,actor_id,actor_name,kind,reason,posted_at,source,details)
    values(event,p_shop,p_actor,actor_label,kind,reason,clock_timestamp(),p_source,metadata);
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
    insert into public.sale_items(shop_id,sale_id,line_number,product_id,product_label,unit,quantity,unit_price_paise,listed_paise,override_reason)
      select p_shop,event,n,p.id,p.name,p.unit,(l->>'quantity')::numeric,(l->>'price')::bigint,
        p.selling_price_paise,btrim(l->>'overrideReason')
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

revoke create on schema private from kirana_writer;
revoke kirana_writer from current_user;

create or replace function public.shop_history(
  page_offset integer default 0, day_filter date default null, kind_filter text default null,
  product_filter uuid default null, customer_filter uuid default null,
  actor_filter uuid default null, source_filter text default null, search_filter text default null
) returns jsonb language sql stable security invoker set search_path='' as $$
  with events as (
    select * from public.activity_events a
    where (day_filter is null or (a.posted_at at time zone 'Asia/Kolkata')::date=day_filter)
      and (kind_filter is null or a.kind::text=kind_filter
        or (kind_filter='udhar' and a.kind='sale' and exists(
          select from public.customer_ledger_entries where event_id=a.id)))
      and (actor_filter is null or a.actor_id=actor_filter)
      and (source_filter is null or a.source=source_filter)
      and (nullif(btrim(search_filter),'') is null or
        strpos(lower(concat_ws(' ',a.id,a.actor_name,a.reason,a.kind,a.original_id,
          a.details->>'name',a.details->>'previousName',a.details->>'email',
          (select description from public.expenses where id=a.id),
          (select concat_ws(' ',supplier,bill_reference) from public.purchases where id=a.id),
          (select string_agg(product_label,' ') from public.purchase_items where purchase_id=a.id),
          (select string_agg(product_label,' ') from public.sale_items where sale_id=a.id),
          (select concat_ws(' ',name,phone) from public.customers where id=coalesce(
            (select customer_id from public.customer_ledger_entries where event_id=a.id),a.id)),
          (select string_agg(coalesce(p.initial_name,p.name),' ') from public.products p
            where p.id=a.id or p.id in (select product_id from public.inventory_movements where event_id=a.id))
        )),lower(btrim(search_filter)))>0)
      and (product_filter is null or a.details->>'product'=product_filter::text or (a.id=product_filter and a.kind='opening_stock')
        or exists (select from public.inventory_movements m where m.event_id=a.id and m.product_id=product_filter))
      and (customer_filter is null or exists (select from public.customer_ledger_entries d
        where d.event_id=a.id and d.customer_id=customer_filter))
    order by a.posted_at desc,a.id desc limit 21 offset greatest(page_offset,0)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',e.id,'kind',e.kind,'at',e.posted_at,'actor',e.actor_id,'source',e.source,
    'actorName',e.actor_name,'details',e.details,'original',e.original_id,'reversedBy',rev.id,
    'reason',e.reason,'name',coalesce(e.details->>'name',x.description,b.supplier,c.name,p.initial_name,p.name),
    'reference',b.bill_reference,'total',case when e.kind='reversal'
      then (-coalesce(s.total_paise,b.total_paise,x.amount_paise,r.amount_paise))::text
      else coalesce(s.total_paise,b.total_paise,x.amount_paise,r.amount_paise,d.delta_paise)::text end,
    'received',case when e.kind='reversal' then (-s.received_paise)::text else s.received_paise::text end,'debt',d.delta_paise::text,'phone',c.phone,
    'quantity',coalesce(m.quantity_delta,case when e.kind='opening_stock' then 0 end)::text,
    'unit',p.unit,
    'lines',coalesce((select jsonb_agg(jsonb_build_object('name',l.product_label,'unit',l.unit,
       'quantity',l.quantity::text,'price',l.unit_price_paise::text,'amount',l.amount_paise::text,
       'listedPrice',l.listed_paise::text,'overrideReason',l.override_reason)
       order by l.line_number) from (
         select line_number,product_label,unit,quantity,unit_price_paise,amount_paise,null::bigint listed_paise,null::text override_reason from public.purchase_items where purchase_id=coalesce(e.original_id,e.id) and shop_id=e.shop_id
         union all
         select line_number,product_label,unit,quantity,unit_price_paise,amount_paise,listed_paise,override_reason from public.sale_items where sale_id=coalesce(e.original_id,e.id) and shop_id=e.shop_id
       ) l),'[]'::jsonb)
  ) order by e.posted_at desc,e.id desc),'[]'::jsonb)
  from events e
  left join public.activity_events rev on rev.original_id=e.id and rev.shop_id=e.shop_id
  left join public.sales s on s.id=coalesce(e.original_id,e.id)
  left join public.purchases b on b.id=coalesce(e.original_id,e.id)
  left join public.repayments r on r.id=coalesce(e.original_id,e.id)
  left join public.expenses x on x.id=coalesce(e.original_id,e.id)
  left join public.customer_ledger_entries d on d.event_id=e.id and d.shop_id=e.shop_id
  left join public.customers c on c.id=coalesce(d.customer_id,e.id)
  left join public.inventory_movements m on m.event_id=e.id and m.shop_id=e.shop_id
    and (e.kind in ('stock_correction','opening_stock') or e.details->>'originalKind' in ('stock_correction','opening_stock') or m.product_id=product_filter)
  left join public.products p on p.id=coalesce(m.product_id,(e.details->>'product')::uuid,e.id);
$$;

create or replace function public.shop_snapshot() returns jsonb
language sql stable security invoker set search_path='' as $$
  with today as (select (now() at time zone 'Asia/Kolkata')::date as day),
  balances as materialized (select * from private.current_balances()),
  me as (select role,user_id from public.shop_memberships where user_id=(select auth.uid())),
  totals as (
    select coalesce(sum(sign*s.total_paise),0)::text sales, coalesce(sum(sign*s.received_paise),0)::text received,
      coalesce(sum(sign*(s.total_paise-s.received_paise)),0)::text credit, coalesce(sum(sign*b.total_paise),0)::text purchases,
      coalesce(sum(sign*x.amount_paise),0)::text expenses, coalesce(sum(sign*r.amount_paise),0)::text repayments
    from (select posted_at,coalesce(original_id,id) id,
        case when original_id is null then 1 else -1 end sign from public.activity_events
        where (select role from me)='owner') a cross join today
    left join public.sales s on s.id=a.id left join public.purchases b on b.id=a.id
    left join public.expenses x on x.id=a.id left join public.repayments r on r.id=a.id
    where a.posted_at >= (today.day::timestamp at time zone 'Asia/Kolkata')
      and a.posted_at < ((today.day+1)::timestamp at time zone 'Asia/Kolkata')
  )
  select jsonb_build_object('shop', (select id from public.shops),'today',today.day,
    'totals',case when (select role from me)='owner' then to_jsonb(totals) end,
    'team',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'member',i.member_id,
        'name',i.name,'email',i.email,'state',case when state='pending' and expires_at<=now()
          then 'expired' else state end) order by i.name,i.expires_at desc)
      from public.employee_invitations i where state<>'cancelled'),'[]'::jsonb),
    'entries', public.shop_history(),
    'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'unit',p.unit,
      'revision',p.revision,'price',p.selling_price_paise::text,'threshold',p.low_stock_threshold::text,
      'stock',coalesce(m.balance,0)::text) order by p.name,p.id)
      from public.products p left join balances m on m.inventory and m.entity=p.id),'[]'::jsonb),
    'customers',case when (select role from me)='employee' then private.customer_lookup(null) else coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,
      'balance',coalesce(d.balance,0)::text,
      'hasOpening',coalesce(d.has_opening,false)) order by c.name,c.id)
      from public.customers c left join balances d on not d.inventory and d.entity=c.id),'[]'::jsonb) end
  ) from today cross join totals;
$$;
