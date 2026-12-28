-- The Data API verifies the JWT and sets request.jwt.claims for this transaction.
-- Never take an owner ID from RPC arguments, headers or editable user metadata.
create function private.onboarding_owner() returns uuid
language sql stable security invoker set search_path = '' as $$
  select case
    when claims->>'role' = 'authenticated' and claims->'is_anonymous' = 'false'::jsonb
    then nullif(claims->>'sub', '')::uuid
  end
  from (select nullif(current_setting('request.jwt.claims', true), '')::jsonb as claims) request
$$;
revoke all on function private.onboarding_owner() from public, anon, authenticated;
grant execute on function private.onboarding_owner() to kirana_onboarder;

-- Only the three onboarding policies change. Owner reads still use auth.uid().
alter policy create_shop on public.shops
  with check ((select private.onboarding_owner()) is not null);
alter policy claim_new_shop on public.shop_memberships
  with check (user_id = (select private.onboarding_owner()));
alter policy find_existing_shop on public.shop_memberships
  using (user_id = (select private.onboarding_owner()));

-- Temporarily inherit the function owner's rights to replace the existing body.
-- The migration runs in one transaction. Preserve its owner, signature and ACL.
grant kirana_onboarder to current_user with inherit true, set false;
create or replace function private.onboard_shop(shop_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.onboarding_owner();
  result uuid;
begin
  if actor is null then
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
revoke kirana_onboarder from current_user;

-- A privileged local installer may have successfully granted the old permissions.
-- Hosted postgres has no grant options here, so it skips these statements.
do $$
begin
  if has_schema_privilege(current_user, 'auth', 'USAGE WITH GRANT OPTION') then
    revoke usage on schema auth from kirana_onboarder;
  end if;
  if has_function_privilege(current_user, 'auth.uid()', 'EXECUTE WITH GRANT OPTION') then
    revoke execute on function auth.uid() from kirana_onboarder;
  end if;
  if has_function_privilege(current_user, 'auth.jwt()', 'EXECUTE WITH GRANT OPTION') then
    revoke execute on function auth.jwt() from kirana_onboarder;
  end if;
end;
$$;
