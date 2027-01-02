-- Phase 6A. A bag is one pack. Size is descriptive and never scales ledger quantities.
-- A nullable cost is a purchase form default, never a retrospective bill price.
alter table public.products
  add column pack_size text,
  add column purchase_price_paise bigint check (purchase_price_paise > 0),
  add constraint valid_pack_size check (pack_size is null or (
    unit='pack' and pack_size ~ '^([1-9][0-9]{0,8} pcs|([1-9][0-9]{0,8}([.][0-9]{0,2}[1-9])?|0[.][0-9]{0,2}[1-9]) (g|kg|ml|litre))$'
    and right(name,length(pack_size)+3)=' · '||pack_size
  ));

-- Keep direct product reads operational. Purchase prices are visible only
-- through a membership-checked read and owner-authored audit entries.
revoke select on public.products from authenticated;
grant select(id,shop_id,name,unit,selling_price_paise,low_stock_threshold,created_at,
  initial_name,revision,pack_size) on public.products to authenticated;
grant kirana_writer to current_user with inherit true, set true;
grant create on schema private to kirana_writer;
grant update(pack_size,purchase_price_paise) on public.products to kirana_writer;

-- Net movements contain one row per product per receipt. Return only the top
-- six positions, never staff identities, sales counts or turnover.
create function private.counter_products()
returns table(product_id uuid, purchase_price bigint, frequent integer)
language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid := private.onboarding_owner();
  tenant uuid;
  is_owner boolean;
begin
  if actor is null then return; end if;
  perform set_config('kirana.actor',actor::text,true);
  select shop_id,role='owner' into tenant,is_owner from public.shop_memberships
    where user_id=actor and revoked_at is null;
  if not found then return; end if;
  perform set_config('kirana.shop',tenant::text,true);
  return query
    with popular as (
      select m.product_id, row_number() over (order by count(*) desc, m.product_id) as position
      from public.inventory_movements m
      where m.shop_id=tenant and m.kind='sale'
        and not exists(select from public.activity_events r
          where r.shop_id=tenant and r.original_id=m.event_id)
      group by m.product_id order by position limit 6
    )
    select p.id,case when is_owner then p.purchase_price_paise end, f.position::integer
    from public.products p left join popular f on f.product_id=p.id where p.shop_id=tenant;
end;
$$;
revoke all on function private.counter_products() from public,anon,authenticated;
grant execute on function private.counter_products() to authenticated;
alter function private.counter_products() owner to kirana_writer;

-- Keep the existing posting command, locks, fingerprints and fixed-source wrappers.
create or replace function private.post_transaction_core(
  p_actor uuid, p_shop uuid, p_key uuid, p_body jsonb, p_source text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  size_label text := p_body->>'packSize';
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

  if op in ('product','edit_product') and (
    coalesce(btrim(p_body->>'name'),'') !~ '[^[:space:]]'
    or (p_body->>'purchasePrice') !~ '^[1-9][0-9]{0,18}$'
  ) then raise exception 'Invalid product'; end if;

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
      if exists(select from jsonb_array_elements(p_body->'lines') l
          where (l->>'product')::uuid=item.id
          and l->>'packSize' is distinct from product.pack_size)
        then raise exception 'Product changed'; end if;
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
    insert into public.products(id,shop_id,name,pack_size,purchase_price_paise,unit,selling_price_paise,low_stock_threshold)
    values(event,p_shop,btrim(p_body->>'name')||coalesce(' · '||size_label,''),
      size_label,(p_body->>'purchasePrice')::bigint,(p_body->>'unit')::public.product_unit,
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
    -- Reversals can return older stock even at zero on hand.
    if prior_product.pack_size is distinct from size_label and (
      not (p_body ? 'packSize') or exists(select from public.inventory_movements
        where shop_id=p_shop and product_id=prior_product.id)
    ) then raise exception 'Pack already used'; end if;
    update public.products set initial_name=coalesce(initial_name,name),
      name=btrim(p_body->>'name')||coalesce(' · '||size_label,''), pack_size=size_label,
      purchase_price_paise=case when p_body ? 'purchasePrice' then (p_body->>'purchasePrice')::bigint
        else purchase_price_paise end,
      low_stock_threshold=(p_body->>'threshold')::public.shop_quantity,
      selling_price_paise=(p_body->>'price')::bigint, revision=revision+1
      where shop_id=p_shop and id=prior_product.id returning * into product;
    if (prior_product.name,prior_product.selling_price_paise,prior_product.low_stock_threshold,
      prior_product.pack_size,prior_product.purchase_price_paise)
      is not distinct from (product.name,product.selling_price_paise,product.low_stock_threshold,
      product.pack_size,product.purchase_price_paise)
    then raise exception 'Product unchanged'; end if;
    metadata := jsonb_build_object('previousName',prior_product.name,
      'previousPackSize',prior_product.pack_size,'previousPurchasePrice',prior_product.purchase_price_paise::text,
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
      'packSize',product.pack_size,'purchasePrice',product.purchase_price_paise::text,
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
      'packSize',p.pack_size,'sizeLocked',m.entity is not null,
      'purchasePrice',counter.purchase_price::text,'frequent',counter.frequent,
      'revision',p.revision,'price',p.selling_price_paise::text,'threshold',p.low_stock_threshold::text,
      'stock',coalesce(m.balance,0)::text) order by p.name,p.id)
      from public.products p left join private.counter_products() counter on counter.product_id=p.id
      left join balances m on m.inventory and m.entity=p.id),'[]'::jsonb),
    'customers',case when (select role from me)='employee' then private.customer_lookup(null) else coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,
      'balance',coalesce(d.balance,0)::text,
      'hasOpening',coalesce(d.has_opening,false)) order by c.name,c.id)
      from public.customers c left join balances d on not d.inventory and d.entity=c.id),'[]'::jsonb) end
  ) from today cross join totals;
$$;
