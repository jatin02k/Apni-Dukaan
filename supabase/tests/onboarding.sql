-- Inside a disposable transaction containing the two original seed shops.
do $$
begin
  if exists (select from pg_roles where rolname='kirana_onboarder'
      and (rolsuper or rolbypassrls or rolcanlogin or rolinherit or rolcreaterole))
    or (select proowner from pg_proc where oid='private.onboard_shop(text)'::regprocedure)
      <> 'kirana_onboarder'::regrole
    or has_function_privilege('anon','public.onboard_shop(text)','execute')
    or has_function_privilege('anon','private.onboard_shop(text)','execute')
    or has_function_privilege('authenticated','private.onboarding_owner()','execute')
    or has_function_privilege('anon','private.onboarding_owner()','execute')
    or has_table_privilege('authenticated','public.shops','insert,update,delete')
    or has_table_privilege('authenticated','public.shop_memberships','insert,update,delete')
    or has_schema_privilege('kirana_onboarder','private','create')
    or has_schema_privilege('kirana_onboarder','auth','usage')
    or exists (select from pg_auth_members where roleid = 'kirana_onboarder'::regrole
      and (inherit_option or set_option)) then
    raise exception 'Unexpected onboarding privileges';
  end if;
end;
$$;

set local role anon;
do $$
begin
  perform public.onboard_shop('Blocked');
  raise exception 'Signed-out onboarding allowed';
exception when insufficient_privilege then null;
end;
$$;
reset role;

insert into auth.users(id) values ('00000000-0000-4000-8000-000000000005');
set local role authenticated;
do $$
declare
  claims text;
  shop uuid;
begin
  foreach claims in array array[
    '', '{}',
    '{"role":"authenticated","is_anonymous":false}',
    '{"sub":"00000000-0000-4000-8000-000000000005","role":"authenticated"}',
    '{"sub":"00000000-0000-4000-8000-000000000005","role":"authenticated","is_anonymous":true}',
    '{"sub":"00000000-0000-4000-8000-000000000005","role":"anon","is_anonymous":false}'
  ] loop
    perform set_config('request.jwt.claims',claims,true);
    begin
      perform public.onboard_shop('Blocked');
      raise exception 'Invalid identity accepted';
    exception when insufficient_privilege then
      if sqlerrm <> 'Owner sign-in required' then raise; end if;
    end;
  end loop;

  -- User-editable metadata must not allow selection of an existing owner.
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-4000-8000-000000000005","role":"authenticated","is_anonymous":false,
      "user_metadata":{"sub":"00000000-0000-4000-8000-000000000001"}}',true);
  shop := public.onboard_shop('  Test shop  ');
  if shop is null or public.onboard_shop('Ignored') is distinct from shop
    or (select count(*) from public.shops) <> 1
    or not exists (select from public.shops where id=shop and name='Test shop')
    or (select count(*) from public.shop_memberships) <> 1
    or not exists (select from public.shop_memberships where shop_id=shop and user_id=auth.uid())
    or exists (select from public.products) then
    raise exception 'New owner onboarding, isolation or retry failed';
  end if;
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
  if public.onboard_shop('Ignored') is distinct from (select id from public.shops where name='Sharma Kirana')
    or exists (select from public.shops where id=shop)
    or exists (select from public.shop_memberships where shop_id=shop) then
    raise exception 'Existing owner lost access or saw another shop';
  end if;
end;
$$;
reset role;
set local role kirana_onboarder;
do $$
begin
  if not row_security_active('public.shops') or not row_security_active('public.shop_memberships')
    or (select count(user_id) from public.shop_memberships) <> 1 then
    raise exception 'Definer role not scoped by RLS';
  end if;
  begin
    insert into public.shop_memberships(shop_id,user_id)
      values (gen_random_uuid(),'00000000-0000-4000-8000-000000000005');
    raise exception 'Claiming another user allowed';
  exception when insufficient_privilege then
    if sqlerrm not like '%row-level security%' then raise; end if;
  end;
end;
$$;
reset role;
\echo 'Onboarding, retries, unauthorized access and two-way shop isolation passed'
