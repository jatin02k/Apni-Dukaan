-- A Phase 5A receipt must still retry even if its legacy price differs.
begin;
\ir ../seed.sql
select m.user_id as actor,m.shop_id as shop,p.id as product,gen_random_uuid() as submission
from public.shop_memberships m join public.products p using(shop_id) limit 1 \gset
select jsonb_build_object('kind','sale','settlement','paid','received','500','total','500',
  'lines',jsonb_build_array(jsonb_build_object('product',:'product','price','500','quantity','1'))) as body \gset
set local role kirana_app;
select private.post_transaction(:'actor',:'shop',:'submission',:'body') as original \gset
set local role kirana_migrator;
\ir ../migrations/20261230110000_employee_permissions.sql
set local role kirana_app;
select private.post_transaction(:'actor',:'shop',:'submission',:'body') <> :'original' as changed \gset
reset role;
\if :changed
  do $$ begin raise exception 'Legacy receipt changed'; end $$;
\endif
do $$ begin
  if exists(select from public.sale_items where listed_paise is not null or override_reason is not null)
    then raise exception 'Legacy price was invented'; end if;
end; $$;
rollback;
\echo 'Phase 5A receipt upgrade passed'
