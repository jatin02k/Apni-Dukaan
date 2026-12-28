#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
bin=${PG_BINDIR:-$(pg_config --bindir 2>/dev/null || true)}
if [[ -z "$bin" ]] && command -v initdb >/dev/null; then
  bin=$(dirname "$(command -v initdb)")
fi
if [[ ! -x "$bin/initdb" ]]; then
  echo 'Install PostgreSQL server tools or set PG_BINDIR to the directory with initdb and pg_ctl.' >&2
  exit 1
fi
# Never accept a database URL. Test only in a new private Unix-socket cluster.
work=$(mktemp -d)
trap '"$bin/pg_ctl" -D "$work/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$work"' EXIT
"$bin/initdb" -D "$work/data" --username=postgres --auth-local=trust --auth-host=reject --no-locale -E UTF8 >/dev/null
"$bin/pg_ctl" -D "$work/data" -l "$work/log" -o "-k $work -c listen_addresses='' -c jit=off" -w start || { cat "$work/log"; exit 1; }
sql() { psql -X -qAt -h "$work" -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
sql -f tests/bootstrap.sql
# CLI v3 uses --remote=<URL> for custom Postgres, including a local Unix socket.
# The host is always the temporary directory above. No project link or external URL.
export SUPABASE_TELEMETRY_DISABLED=1
socket_url="postgresql://postgres@localhost/postgres?host=$work&sslmode=disable"
supabase db push --dry-run --skip-vault --remote="$socket_url" --workdir ..
# Exercise the upgrade with existing data, then discard it before the clean install.
sql -c 'begin' -f migrations/20261228000100_shop_ownership.sql \
  -f migrations/20261228000200_shop_records.sql -f seed.sql \
  -f migrations/20261228101707_inventory_ledger_integrity.sql -c 'rollback'
echo "Seeded schema upgrade passed"
for migration in migrations/*.sql; do
  sql -1 -f "$migration"
done
sql -f seed.sql
sql -f seed.sql
sql -f tests/isolation.sql
# Race two first requests. One holds its transaction open while the other starts.
actor=00000000-0000-4000-8000-000000000003
sql -c "insert into auth.users(id) values ('$actor')"
onboard() {
  sql -c "begin; set local role authenticated; set local request.jwt.claims = '{\"sub\":\"$actor\"}';
    select public.onboard_shop('Concurrent shop'); select pg_sleep(0.2); commit;"
}
onboard > "$work/first" &
first=$!
onboard > "$work/second"
wait "$first"
cmp "$work/first" "$work/second"
[[ $(sql -c "select count(*) from public.shops") == 3 ]]
[[ $(sql -c "select count(*) from public.shop_memberships") == 3 ]]
echo "Concurrent owner onboarding passed"

# Competing corrections each consume all remaining stock. Exactly one can commit.
withdraw() {
  sql -c "begin;
    with correction as (
      insert into public.activity_events(shop_id,actor_id,kind,reason)
      select shop_id,user_id,'stock_correction','Damaged packs' from public.shop_memberships
      where user_id = '00000000-0000-4000-8000-000000000001' returning shop_id,id
    )
    insert into public.inventory_movements(shop_id,event_id,product_id,unit,kind,quantity_delta)
      select c.shop_id,c.id,p.id,p.unit,'stock_correction',-2
      from correction c join public.products p on p.shop_id=c.shop_id;
    select pg_sleep(0.2); commit;"
}
withdraw > "$work/a" 2>&1 &
first=$!
successes=0
if withdraw > "$work/b" 2>&1; then successes=$((successes+1)); fi
if wait "$first"; then successes=$((successes+1)); fi
[[ $successes == 1 ]] && grep -q 'Insufficient stock' "$work/a" "$work/b" || {
  cat "$work/a" "$work/b" >&2
  exit 1
}
[[ $(sql -c "select count(*) from public.activity_events where kind='stock_correction'") == 1 ]]
[[ $(sql -c "select sum(quantity_delta) from public.inventory_movements m
  join public.shops s on m.shop_id=s.id where s.name='Sharma Kirana'") == 0 ]]
echo "Concurrent stock and rollback checks passed"
