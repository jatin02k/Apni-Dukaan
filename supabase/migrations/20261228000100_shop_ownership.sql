-- Supabase Auth owns identity. The app never accepts an owner or shop ID at signup.
create table public.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and name ~ '[^[:space:]]' and char_length(name) between 1 and 100),
  time_zone text not null default 'Asia/Kolkata' check (time_zone = 'Asia/Kolkata'),
  created_at timestamptz not null default now()
);

create table public.shop_memberships (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null unique references public.shops(id),
  user_id uuid not null unique references auth.users(id),
  role text not null default 'owner' check (role = 'owner'),
  created_at timestamptz not null default now(),
  unique (shop_id, user_id)
);

alter table public.shops enable row level security;
alter table public.shop_memberships enable row level security;
revoke all on public.shops, public.shop_memberships from public, anon, authenticated;
grant select on public.shops, public.shop_memberships to authenticated;

create policy own_membership on public.shop_memberships for select to authenticated
  using (user_id = (select auth.uid()));
create policy own_shop on public.shops for select to authenticated
  using (id in (select shop_id from public.shop_memberships where user_id = (select auth.uid())));

-- A non-login role can create an owner pair, but cannot change existing shops.
create schema if not exists private;
create role kirana_onboarder nologin noinherit;
grant kirana_onboarder to current_user;
grant usage on schema public, auth to kirana_onboarder;
grant usage, create on schema private to kirana_onboarder;
grant execute on function auth.uid(), auth.jwt() to kirana_onboarder;
grant insert (id,name) on public.shops to kirana_onboarder;
grant insert (shop_id,user_id), select (shop_id,user_id) on public.shop_memberships to kirana_onboarder;
create policy create_shop on public.shops for insert to kirana_onboarder
  with check ((select auth.uid()) is not null);
create policy claim_new_shop on public.shop_memberships for insert to kirana_onboarder
  with check (user_id = (select auth.uid()));
create policy find_existing_shop on public.shop_memberships for select to kirana_onboarder
  using (user_id = (select auth.uid()));

create function private.onboard_shop(shop_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  result uuid;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Owner sign-in required' using errcode = '42501';
  end if;
  if shop_name is null or btrim(shop_name) !~ '[^[:space:]]' or char_length(btrim(shop_name)) > 100 then
    raise exception 'Invalid shop name' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text, 0));
  select shop_id into result from public.shop_memberships where user_id = actor;
  if found then return result; end if;

  result := gen_random_uuid();
  insert into public.shops(id, name) values (result, btrim(shop_name));
  insert into public.shop_memberships(shop_id, user_id) values (result, actor);
  return result;
end;
$$;
revoke all on function private.onboard_shop(text) from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.onboard_shop(text) to authenticated;
alter function private.onboard_shop(text) owner to kirana_onboarder;
revoke create on schema private from kirana_onboarder;
revoke kirana_onboarder from current_user;

-- Only this invoker wrapper is exposed to PostgREST.
create function public.onboard_shop(shop_name text) returns uuid
language sql security invoker set search_path = ''
as $$ select private.onboard_shop(shop_name) $$;
revoke all on function public.onboard_shop(text) from public, anon, authenticated;
grant execute on function public.onboard_shop(text) to authenticated;
