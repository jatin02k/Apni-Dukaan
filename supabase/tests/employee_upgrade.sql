-- Exercise an outstanding manual retry across the migration in a disposable database.
begin;
\ir ../seed.sql
select user_id as actor, shop_id as shop, gen_random_uuid() as submission
  from public.shop_memberships limit 1 \gset
\set body '{"kind":"expense","description":"Transport","total":"100"}'
set local role kirana_app;
select private.post_voice_transaction(:'actor', :'shop', :'submission', :'body') as original \gset
reset role;
set local role kirana_migrator;
\ir ../migrations/20261229133010_employee_audit.sql
set local role kirana_app;
select private.post_voice_transaction(:'actor', :'shop', :'submission', :'body') <> :'original' as changed \gset
reset role;
\if :changed
  do $$ begin raise exception 'Voice retry returned a different receipt'; end $$;
\endif
do $$
begin
  if (select count(*) from public.activity_events where source='voice' and actor_name='Owner') <> 1 then
    raise exception 'Existing activity changed during upgrade';
  end if;
end;
$$;
rollback;
