-- Existing pack names, stock and receipt fingerprints must survive the 5B upgrade.
begin;
\ir ../seed.sql
select user_id actor,shop_id shop,gen_random_uuid() submission
  from public.shop_memberships limit 1 \gset
select '{"kind":"product","name":"Old tea 250 g","unit":"pack","count":"4","price":"3000"}' body \gset
set local role kirana_app;
select private.post_transaction(:'actor',:'shop',:'submission',:'body') original \gset
set local role kirana_migrator;
\ir ../migrations/20270102091950_wholesale_inventory.sql
set local role kirana_app;
select private.post_transaction(:'actor',:'shop',:'submission',:'body') <> :'original' as changed \gset
reset role;
\if :changed
  do $$ begin raise exception 'Legacy retry changed receipt'; end $$;
\endif
do $$ begin
  if exists(select from public.products where pack_size is not null or purchase_price_paise is not null)
    or (select sum(quantity_delta) from public.inventory_movements m join public.products p
      on m.product_id=p.id where p.name='Old tea 250 g') is distinct from 4
    then raise exception 'Legacy size, price or stock changed'; end if;
end; $$;
rollback;
\echo 'Phase 5B upgrade preserved legacy pack, stock and receipt'
