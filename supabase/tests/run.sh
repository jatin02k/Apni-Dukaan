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
# Reproduce the SQL Editor install without grant options on auth. Run the
# correction as that same non-superuser, before any inventory triggers exist.
sql -c 'begin; set local role kirana_migrator' \
  -f migrations/20261228000100_shop_ownership.sql \
  -f migrations/20261228000200_shop_records.sql -c 'reset role' -f seed.sql \
  -f tests/before_onboarding_fix.sql -c 'set local role kirana_migrator' \
  -f migrations/20261228000300_onboarding_identity.sql -c 'reset role' \
  -f tests/onboarding.sql -c 'set local role kirana_migrator' \
  -f migrations/20261228101707_inventory_ledger_integrity.sql -c 'rollback'
echo "Seeded schema upgrade passed"
for migration in migrations/*.sql; do
  if [[ "$migration" == migrations/20261228170035_voice_entry_source.sql ]]; then
    # Exercise the upgrade over existing manual events before the fresh install.
    sql -f tests/voice_upgrade.sql
  fi
  if [[ "$migration" == migrations/*_employee_audit.sql ]]; then
    sql -f tests/employee_upgrade.sql
  fi
  if [[ "$migration" == migrations/*_employee_permissions.sql ]]; then
    sql -f tests/permissions_upgrade.sql
  fi
  if [[ "$migration" == migrations/*_wholesale_inventory.sql ]]; then
    sql -f tests/wholesale_upgrade.sql
  fi
  sql -1 -c 'set local role kirana_migrator' -f "$migration"
done
sql -f seed.sql
sql -f seed.sql
sql -c 'begin' -f tests/onboarding.sql -c 'rollback'
sql -f tests/isolation.sql
sql -f tests/transactions.sql
sql -f tests/voice.sql
sql -f tests/employees.sql
sql -f tests/permissions.sql
sql -f tests/wholesale.sql
echo "Voice activity upgrade, grants and retry checks passed"
# Race two first requests. One holds its transaction open while the other starts.
actor=00000000-0000-4000-8000-000000000003
sql -c "insert into auth.users(id) values ('$actor')"
onboard() {
  sql -c "begin; set local role authenticated; set local request.jwt.claims = '{\"sub\":\"$actor\",\"role\":\"authenticated\",\"is_anonymous\":false}';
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

# Race real posting commands in the second shop. Hold locks across sessions.
owner_id=00000000-0000-4000-8000-000000000002
tenant=$(sql -c "select shop_id from public.shop_memberships where user_id='$owner_id'")
product=$(sql -c "select id from public.products where shop_id='$tenant'")
customer=$(sql -c "select id from public.customers where shop_id='$tenant'")
post_entry() {
  sql -c "begin; set local role kirana_app;
    select private.post_transaction('$owner_id','$tenant',$1,'$2'::jsonb);
    select pg_sleep(0.2); commit;"
}
race_post() {
  local payload=$1 failure=$2 successes=0 first
  post_entry 'gen_random_uuid()' "$payload" > "$work/a" 2>&1 &
  first=$!
  if post_entry 'gen_random_uuid()' "$payload" > "$work/b" 2>&1; then successes=$((successes+1)); fi
  if wait "$first"; then successes=$((successes+1)); fi
  [[ $successes == 1 ]] && grep -q "$failure" "$work/a" "$work/b" || {
    cat "$work/a" "$work/b" >&2
    exit 1
  }
}
key="'00000000-0000-4000-8000-000000000099'"
expense='{"kind":"expense","description":"Test","total":"100"}'
post_entry "$key" "$expense" > "$work/a" &
first=$!
post_entry "$key" "$expense" > "$work/b"
wait "$first"
cmp "$work/a" "$work/b"
race_post "{\"kind\":\"sale\",\"settlement\":\"paid\",\"total\":\"6000\",\"received\":\"6000\",
  \"lines\":[{\"product\":\"$product\",\"quantity\":\"2\",\"price\":\"3000\"}]}" 'Insufficient stock'
race_post "{\"kind\":\"repayment\",\"customer\":\"$customer\",\"total\":\"6000\",\"expected\":\"6000\"}" 'Excess repayment'
[[ $(sql -c "select sum(quantity_delta) from public.inventory_movements where product_id='$product'") == 0 ]]
[[ $(sql -c "select sum(delta_paise) from public.customer_ledger_entries where customer_id='$customer'") == 0 ]]
[[ $(sql -c "select count(*) from public.activity_events where shop_id='$tenant'") == 8 ]]
echo "Concurrent duplicate submission, last stock and final repayment passed"

# Two concurrent reversals with different keys may offset an original only once.
original=$(sql -c "select event_id from public.idempotency_records where submission_key=$key")
race_post "{\"kind\":\"reversal\",\"original\":\"$original\",\"reason\":\"Duplicate\"}" 'Cannot reverse entry'
[[ $(sql -c "select count(*) from public.activity_events where original_id='$original'") == 1 ]]
echo "Concurrent reversal protection passed"

if [[ ${1:-} == --browser ]]; then
  cd ..
  shift
  KIRANA_TEST_SOCKET="$work/.s.PGSQL.5432" npm run test:e2e -- "$@"
fi
