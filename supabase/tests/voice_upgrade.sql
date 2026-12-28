-- Exercise an outstanding manual retry across the migration in a disposable database.
begin;
\ir ../seed.sql
select user_id as actor, shop_id as shop, gen_random_uuid() as submission
  from public.shop_memberships limit 1 \gset
\set body '{"kind":"expense","description":"Transport","total":"100"}'
set local role kirana_app;
select private.post_transaction(:'actor', :'shop', :'submission', :'body') as original \gset
reset role;
\ir ../migrations/20261228170035_voice_entry_source.sql
set local role kirana_app;
select private.post_transaction(:'actor', :'shop', :'submission', :'body') <> :'original' as changed \gset
reset role;
\if :changed
  do $$ begin raise exception 'Manual retry returned a different receipt'; end $$;
\endif
do $$
begin
  if exists (select from public.activity_events where source <> 'manual') then
    raise exception 'Existing activity changed during upgrade';
  end if;
end;
$$;
rollback;
