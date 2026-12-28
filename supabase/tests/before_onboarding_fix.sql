-- Run only in the restricted upgrade fixture, after the two original scripts.
do $$
begin
  if has_schema_privilege('kirana_onboarder','auth','usage')
    or has_schema_privilege('kirana_migrator','auth','usage with grant option') then
    raise exception 'Fixture does not reproduce hosted auth restrictions';
  end if;
end;
$$;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}';
do $$
begin
  perform public.onboard_shop('Existing owner');
  raise exception 'Expected the original onboarding failure';
exception when insufficient_privilege then
  if sqlerrm <> 'permission denied for schema auth' then raise; end if;
end;
$$;
reset role;
\echo 'Reproduced missing auth schema access before correction'
