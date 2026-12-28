-- A domain checks precision before coercion. numeric(18,3) alone rounds excess digits.
create domain public.shop_quantity as numeric
  check (abs(value) < 1000000000000000 and value = trunc(value, 3));
create type public.product_unit as enum ('piece', 'pack', 'kg', 'litre');
create type public.event_kind as enum (
  'opening_stock', 'stock_correction', 'purchase', 'sale',
  'opening_debt', 'repayment', 'expense', 'reversal'
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  name text not null check (name ~ '[^[:space:]]'),
  unit public.product_unit not null,
  selling_price_paise bigint check (selling_price_paise > 0),
  low_stock_threshold public.shop_quantity check (low_stock_threshold >= 0),
  created_at timestamptz not null default now(),
  check (unit in ('kg','litre') or low_stock_threshold = trunc(low_stock_threshold)),
  unique (shop_id, id, unit)
);
create unique index product_names on public.products (shop_id, lower(btrim(name)));

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  name text not null check (name ~ '[^[:space:]]'),
  phone text check (phone ~ '[^[:space:]]'),
  created_at timestamptz not null default now(),
  unique (shop_id, id)
);
create index customer_names on public.customers (shop_id, lower(name));

create table public.activity_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  actor_id uuid not null,
  kind public.event_kind not null,
  source text not null default 'manual' check (source in ('manual','voice','bill')),
  posted_at timestamptz not null default now(),
  reason text,
  original_id uuid,
  unique (shop_id, id),
  unique (shop_id, id, kind),
  unique (shop_id, id, actor_id),
  unique (shop_id, original_id),
  foreign key (shop_id, actor_id) references public.shop_memberships(shop_id, user_id),
  foreign key (shop_id, original_id) references public.activity_events(shop_id, id),
  check (kind not in ('stock_correction','opening_debt','reversal') or
    (reason is not null and reason ~ '[^[:space:]]')),
  check ((kind = 'reversal') = (original_id is not null) and original_id is distinct from id),
  check (source <> 'bill' or kind = 'purchase')
);
create index activity_by_date on public.activity_events (shop_id, posted_at desc, id desc);

create table public.idempotency_records (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  actor_id uuid not null,
  submission_key uuid not null,
  fingerprint text not null check (fingerprint <> ''),
  event_id uuid not null,
  created_at timestamptz not null default now(),
  unique (shop_id, actor_id, submission_key),
  unique (shop_id, event_id),
  foreign key (shop_id, actor_id) references public.shop_memberships(shop_id, user_id),
  foreign key (shop_id, event_id, actor_id) references public.activity_events(shop_id, id, actor_id)
);

-- Transaction headers share their event ID. Typed references prevent reusing a sale as an expense.
create table public.purchases (
  id uuid primary key,
  shop_id uuid not null references public.shops(id),
  kind public.event_kind generated always as ('purchase'::public.event_kind) stored,
  total_paise bigint not null check (total_paise > 0),
  supplier text,
  bill_reference text,
  bill_date date,
  unique (shop_id, id),
  foreign key (shop_id, id, kind) references public.activity_events(shop_id, id, kind)
);

create table public.sales (
  id uuid primary key,
  shop_id uuid not null references public.shops(id),
  kind public.event_kind generated always as ('sale'::public.event_kind) stored,
  customer_id uuid,
  total_paise bigint not null check (total_paise > 0),
  received_paise bigint not null check (received_paise between 0 and total_paise),
  check (received_paise = total_paise or customer_id is not null),
  unique (shop_id, id),
  foreign key (shop_id, id, kind) references public.activity_events(shop_id, id, kind),
  foreign key (shop_id, customer_id) references public.customers(shop_id, id)
);
create index customer_sales on public.sales (shop_id, customer_id);

create table public.purchase_items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  purchase_id uuid not null,
  line_number integer not null check (line_number > 0),
  product_id uuid not null,
  product_label text not null check (product_label ~ '[^[:space:]]'),
  unit public.product_unit not null,
  quantity public.shop_quantity not null check (quantity > 0),
  unit_price_paise bigint not null check (unit_price_paise > 0),
  amount_paise bigint generated always as (round(quantity * unit_price_paise)::bigint) stored,
  check (amount_paise > 0),
  check (unit in ('kg','litre') or quantity = trunc(quantity)),
  unique (shop_id, purchase_id, line_number),
  foreign key (shop_id, purchase_id) references public.purchases(shop_id, id),
  foreign key (shop_id, product_id, unit) references public.products(shop_id, id, unit)
);
create index purchased_products on public.purchase_items (shop_id, product_id);

create table public.sale_items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  sale_id uuid not null,
  line_number integer not null check (line_number > 0),
  product_id uuid not null,
  product_label text not null check (product_label ~ '[^[:space:]]'),
  unit public.product_unit not null,
  quantity public.shop_quantity not null check (quantity > 0),
  unit_price_paise bigint not null check (unit_price_paise > 0),
  amount_paise bigint generated always as (round(quantity * unit_price_paise)::bigint) stored,
  check (amount_paise > 0),
  check (unit in ('kg','litre') or quantity = trunc(quantity)),
  unique (shop_id, sale_id, line_number),
  foreign key (shop_id, sale_id) references public.sales(shop_id, id),
  foreign key (shop_id, product_id, unit) references public.products(shop_id, id, unit)
);
create index sold_products on public.sale_items (shop_id, product_id);

create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  event_id uuid not null,
  kind public.event_kind not null,
  product_id uuid not null,
  unit public.product_unit not null,
  quantity_delta public.shop_quantity not null check (quantity_delta <> 0),
  unique (shop_id, event_id, product_id),
  foreign key (shop_id, product_id, unit) references public.products(shop_id, id, unit),
  foreign key (shop_id, event_id, kind) references public.activity_events(shop_id, id, kind),
  check (unit in ('kg','litre') or quantity_delta = trunc(quantity_delta)),
  check ((kind in ('opening_stock','purchase') and quantity_delta > 0)
    or (kind = 'sale' and quantity_delta < 0) or kind in ('stock_correction','reversal'))
);
create index stock_by_product on public.inventory_movements (shop_id, product_id, event_id);
create unique index one_opening_count on public.inventory_movements (shop_id, product_id)
  where kind = 'opening_stock';

create table public.repayments (
  id uuid primary key,
  shop_id uuid not null references public.shops(id),
  kind public.event_kind generated always as ('repayment'::public.event_kind) stored,
  customer_id uuid not null,
  amount_paise bigint not null check (amount_paise > 0),
  foreign key (shop_id, customer_id) references public.customers(shop_id, id),
  foreign key (shop_id, id, kind) references public.activity_events(shop_id, id, kind)
);
create index customer_repayments on public.repayments (shop_id, customer_id);

create table public.customer_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  customer_id uuid not null,
  event_id uuid not null,
  kind public.event_kind not null,
  delta_paise bigint not null check (delta_paise <> 0),
  unique (shop_id, event_id),
  foreign key (shop_id, customer_id) references public.customers(shop_id, id),
  foreign key (shop_id, event_id, kind) references public.activity_events(shop_id, id, kind),
  check ((kind in ('opening_debt','sale') and delta_paise > 0)
    or (kind = 'repayment' and delta_paise < 0) or kind = 'reversal')
);
create index debt_by_customer on public.customer_ledger_entries (shop_id, customer_id, event_id);

create table public.expenses (
  id uuid primary key,
  shop_id uuid not null references public.shops(id),
  kind public.event_kind generated always as ('expense'::public.event_kind) stored,
  description text not null check (description ~ '[^[:space:]]'),
  amount_paise bigint not null check (amount_paise > 0),
  foreign key (shop_id, id, kind) references public.activity_events(shop_id, id, kind)
);

-- Explicit allowlist. No API role may mutate business records. Receipts stay private.
do $$
declare
  t text;
begin
  foreach t in array array['products','customers','activity_events','idempotency_records',
    'purchases','purchase_items','sales','sale_items','inventory_movements',
    'repayments','customer_ledger_entries','expenses']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    if t <> 'idempotency_records' then
      execute format('grant select on public.%I to authenticated', t);
      execute format('create policy member_read on public.%I for select to authenticated
        using (shop_id in (select shop_id from public.shop_memberships where user_id = (select auth.uid())))', t);
    end if;
  end loop;
end;
$$;
