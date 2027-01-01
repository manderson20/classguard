#!/usr/bin/env bash
# Runs restore-points.sh against real database servers (a primary and a
# streaming standby), a throwaway git repository and a stand-in API. Needs
# Docker, root, and `npm ci` done in backend/ (for the real migrations).
#   sudo bash infrastructure/restore-points/test.sh
# shellcheck disable=SC2030,SC2031
set -Eeuo pipefail
trap 'echo "Stopped at line $LINENO: $BASH_COMMAND" >&2' ERR

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$(dirname "$HERE")")"
IMAGE=$(sed -nE 's/.*image: *(timescale[^[:space:]]*).*/\1/p' "$ROOT/docker-compose.yml")
W=$(mktemp -d /tmp/cg-restore-test.XXXXXX)
export CLASSGUARD_API_TRIES=5 CLASSGUARD_COPY_INLINE=1
trap cleanup EXIT

cleanup() {
  for s in one two; do
    [[ ! -d "$W/$s/repo" ]] || ( cd "$W/$s/repo" && git reset -q --hard && docker compose down -v --rmi local >/dev/null 2>&1 ) || true
  done
  docker volume rm -f rp-one_data rp-two_data >/dev/null 2>&1 || true
  docker network rm rp-net >/dev/null 2>&1 || true
  rm -rf "${W:?}"
}
ok()    { echo "ok - $*"; }
die()   { echo "NOT OK - $*" >&2; tail -40 "$W/log" >&2 || true; [[ ! -d /run/systemd/system ]] || journalctl -u classguard-restore --no-pager -n 40 >&2 || true; exit 1; }
equal() { [[ "$2" == "$3" ]] && ok "$1" || die "$1: expected '$3', got '$2'"; }

# on <server> <command>: with that server's folders and containers
on() {
  local s="$1"; shift
  CLASSGUARD_STATE_DIR="$W/$s/state" RESTORE_POINT_DIR="$W/$s/points" CLASSGUARD_PG="rp-$s-postgres" CLASSGUARD_API="rp-$s-api" "$@"
}
script() { local s="$1"; shift; on "$s" bash "$W/$s/repo/infrastructure/restore-points/restore-points.sh" "$@" >>"$W/log" 2>&1; }
db()      { local s="$1"; shift; docker exec "rp-$s-postgres" psql -X -qtA -v ON_ERROR_STOP=1 -U classguard classguard -c "$1"; }
version() { docker exec "rp-$1-api" wget -qO- http://localhost:3001/health; }
points()  { ls "$W/one/points" | grep -c 'json$'; }
newest()  { ls "$W/one/points" | grep 'json$' | sort | tail -1 | cut -d. -f1; }
ask()     { db one "INSERT INTO restore_point_tasks (kind, point_id, note) VALUES ('$1', NULLIF('$2', ''), 'it''s \"quoted\"')"; }
task()    { db one "SELECT kind || ' ' || status FROM restore_point_tasks ORDER BY created_at DESC LIMIT 1"; }
tick()    { local code=0; script "$1" tick || code=$?; echo "$code"; }
caught_up() { # the standby is connected and has everything; a restore may restart the primary's database
  local at
  for _ in $(seq 60); do
    at=$(db one "SELECT pg_current_wal_lsn()" 2>/dev/null) && [[ "$(db two "SELECT pg_last_wal_replay_lsn() >= '$at' FROM pg_stat_wal_receiver WHERE status = 'streaming'")" == t ]] && return 0
    sleep 1
  done
  die "the standby didn't catch up"
}
release() { # version [health]: commit a version in server one's repository
  cd "$W/one/repo"
  echo "{\"version\":\"$1\"}" > backend/package.json
  echo "const v=require('./package.json').version;require('http').createServer((q,r)=>{r.statusCode=${2:-200};r.end(v)}).listen(3001)" > backend/server.js
  git add -A; git commit -qm "$1"
}
up() { ( cd "$W/$1/repo"; { docker compose build -q && docker compose up -d "${@:2}"; } >>"$W/log" 2>&1 ) || die "starting server $1"; }

# --- A small ClassGuard, version 1 --------------------------------------------
mkdir -p "$W"/one/repo/{backend,infrastructure/{postgres,kea}}
cd "$W/one/repo"
git init -q; git config user.email test@example.org; git config user.name Test
cp -R "$HERE" infrastructure/
echo 'ARG KEA_VERSION=1' > infrastructure/kea/Dockerfile
sed '/^hostssl replication/d' "$ROOT/infrastructure/postgres/pg_hba.conf" > infrastructure/postgres/pg_hba.conf
echo '.env' > .gitignore
printf 'NODE_ID=one\nS=one\nDB_PASSWORD=test\nPOINTS=%s\n' "$W/one/points" > .env
printf 'FROM node:26.15.1-alpine\nWORKDIR /app\nCOPY . .\nCMD ["node","server.js"]\n' > backend/Dockerfile
cat > docker-compose.yml <<YML
name: rp-\${S}
networks: { default: { name: rp-net, external: true } }
volumes: { data: }
services:
  postgres:
    image: $IMAGE
    container_name: rp-\${S}-postgres
    environment: { POSTGRES_DB: classguard, POSTGRES_USER: classguard, POSTGRES_PASSWORD: test }
    volumes: [ "data:/var/lib/postgresql/data" ]
    ports: [ "127.0.0.1::5432" ]
  redis: { image: "node:26.15.1-alpine", command: "sleep infinity", init: true }
  dns: { image: "node:26.15.1-alpine", command: "sleep infinity", init: true }
  frontend: { image: "node:26.15.1-alpine", command: "sleep infinity", init: true }
  api: { build: ./backend, container_name: "rp-\${S}-api", init: true }
YML
release 1.0.0
docker network create rp-net >/dev/null
for i in "$IMAGE" node:26.15.1-alpine; do docker pull -q "$i" >/dev/null; done
up one
for _ in $(seq 60); do docker logs rp-one-postgres 2>&1 | grep -q 'init process complete' && docker exec rp-one-postgres pg_isready -q -U classguard && break; sleep 1; done
sleep 2
( cd "$ROOT/backend"; DATABASE_URL="postgresql://classguard:test@$(docker port rp-one-postgres 5432)/classguard" JWT_SECRET=x node src/scripts/migrate.js ) >"$W/log" 2>&1 || die "migrations"

db one "INSERT INTO nodes (node_id, hostname, ip, ha_role) VALUES ('one','one','10.0.0.1','primary')
        ON CONFLICT DO NOTHING;
        INSERT INTO settings (key, value) VALUES ('probe', 'old') ON CONFLICT (key) DO UPDATE SET value = 'old';
        INSERT INTO dns_logs (domain, action) SELECT 'a.example', 'allowed' FROM generate_series(1, 5000)" \
  || die "test data"
# The copy is made while the update is running, as in real life.
db one "INSERT INTO update_schedule (node_id, target_version, scheduled_at, status) VALUES ('one', '2.0.0', NOW(), 'in_progress')"

# Encrypted connections, as install.sh sets up.
openssl req -new -x509 -days 2 -nodes -subj '/CN=test' -keyout "$W/server.key" -out "$W/server.crt" 2>/dev/null
for f in key crt; do docker cp -q "$W/server.$f" "rp-one-postgres:/var/lib/postgresql/data/server.$f"; done
docker exec rp-one-postgres sh -c 'chown postgres $PGDATA/server.*; chmod 600 $PGDATA/server.key'
db one "ALTER SYSTEM SET ssl = on"; db one "SELECT pg_reload_conf()" >/dev/null

PASSIVE='{"passive":true,"enabledBy":"O'"'"'Neil"}'

# --- Update to version 2 ---------------------------------------------------------
# From here on Postgres can read the restore points, as after the update that brings the copies.
sed -i 's|^    volumes: \[ "data:/var/lib/postgresql/data" \]|    volumes: [ "data:/var/lib/postgresql/data", "${POINTS}:/restore-points:ro" ]|' docker-compose.yml
release 2.0.0
script one before-update || die "restore point before an update"
V1=$(newest)
equal "records the running version, not the one just downloaded" "$(jq -r '.version + ">" + .to_version' "$W/one/points/$V1.json")" "1.0.0>2.0.0"
equal "only root can read the copy" "$(stat -c %a "$W/one/points/$V1.dump")" 600
sleep 1; script one before-update; equal "a retry replaces the copy while the database is unchanged" "$(points)" 1
V1=$(newest)
db one "CREATE TABLE new_in_two (x int); INSERT INTO schema_migrations (filename) VALUES ('999_two.sql');
        UPDATE settings SET value = 'new' WHERE key = 'probe'; INSERT INTO settings (key, value) VALUES ('dry_run_state', '${PASSIVE//\'/\'\'}'), ('update_channel', 'development'); UPDATE update_schedule SET status = 'completed'"
sleep 1; script one before-update; equal "a retry after the database changed keeps the good copy" "$(newest)" "$V1"
up one; git rev-parse HEAD > "$W/one/state/installed-commit"
for _ in $(seq 30); do docker exec rp-one-postgres pg_isready -q -U classguard && break; sleep 1; done
equal "running version 2" "$(version one)" 2.0.0
script one before-update; equal "no copy when nothing would change" "$(points)" 1

# --- Add a standby, running version 2 too --------------------------------------------
db one "CREATE ROLE replicator REPLICATION LOGIN PASSWORD 'rep'"
docker exec rp-one-postgres sh -c 'echo "host replication replicator all scram-sha-256" >> $PGDATA/pg_hba.conf'
db one "SELECT pg_reload_conf(); INSERT INTO nodes (node_id, hostname, ip, ha_role) VALUES ('two','two','10.0.0.2','standby')" >/dev/null
mkdir -p "$W/two"; git clone -q "$W/one/repo" "$W/two/repo"
printf 'NODE_ID=two\nS=two\nDB_PASSWORD=test\nPOINTS=%s\n' "$W/two/points" > "$W/two/repo/.env"
docker run --rm --network rp-net -e PGPASSWORD=rep -v rp-two_data:/d --user root "$IMAGE" \
  sh -c 'chown postgres /d; exec su-exec postgres pg_basebackup -h rp-one-postgres -U replicator -D /d -c fast -Xs -R' >>"$W/log" 2>&1 || die "basebackup"
up two
for _ in $(seq 30); do docker exec rp-two-postgres pg_isready -q -U classguard && break; sleep 1; done
equal "standby replicates" "$(db two "SELECT pg_is_in_recovery()::text || (SELECT value FROM settings WHERE key = 'probe')")" truenew
equal "nothing for the standby to do yet" "$(tick two) $(version two)" "0 2.0.0"

# --- A backup by hand, from the page ------------------------------------------------
ask create ''
equal "the tick makes it" "$(tick one) $(task)" "0 create completed"
MANUAL=$(newest)
equal "with its note" "$(jq -r '.reason + " " + .note' "$W/one/points/$MANUAL.json")" "manual it's \"quoted\""

# --- Back to version 1, with somebody holding connections open ----------------------------
( docker exec rp-one-postgres psql -U classguard classguard -c 'SELECT pg_sleep(300)' >/dev/null 2>&1 || true ) &
( docker exec rp-two-postgres psql -U classguard classguard -c 'SELECT pg_sleep(300)' >/dev/null 2>&1 || true ) &
echo '# standby entry' >> infrastructure/postgres/pg_hba.conf
ask restore "$V1"
equal "the tick stops the watcher afterwards" "$(tick one)" 10
equal "version 1 runs again" "$(version one)" 1.0.0
equal "with its settings"    "$(db one "SELECT value FROM settings WHERE key = 'probe'")" old
equal "and its history"      "$(db one 'SELECT count(*) FROM dns_logs')" 5000
equal "without the newer tables" "$(db one "SELECT to_regclass('new_in_two') IS NULL")" t
equal "the interrupted update doesn't start again" "$(db one "SELECT count(*) FROM update_schedule WHERE status IN ('pending','in_progress')")" 0
equal "Passive Mode stays on" "$(db one "SELECT value FROM settings WHERE key = 'dry_run_state'")" "$PASSIVE"
equal "the update channel stays" "$(db one "SELECT value FROM settings WHERE key = 'update_channel'")" development
equal "the standby that joined later is still known" "$(db one "SELECT ha_role FROM nodes WHERE node_id = 'two'")" standby
equal "the page can show the result" "$(task)" "restore completed"
equal "replication entries are kept" "$(tail -1 infrastructure/postgres/pg_hba.conf)" '# standby entry'
equal "nothing is left behind" "$(docker exec rp-one-postgres psql -qtAU classguard postgres -c "SELECT count(*) FROM pg_database WHERE datname LIKE 'classguard_%'") $(docker images -q --filter 'reference=classguard-kept/*' | wc -l) $(ls "$W/one/state/restore")" "0 0 run.sh"
SAFETY=$(newest)
equal "the state before the restore was saved" "$(jq -r '.reason + " " + .version' "$W/one/points/$SAFETY.json")" "restore 2.0.0"

caught_up
equal "the standby has the older database" "$(db two "SELECT value FROM settings WHERE key = 'probe'")" old
equal "and switches to version 1" "$(tick two) $(version two)" "10 1.0.0"
equal "once" "$(tick two)" 0

# --- Undo that restore --------------------------------------------------------------
ask restore "$SAFETY"
equal "restoring the saved state" "$(tick one) $(version one) $(db one "SELECT value FROM settings WHERE key = 'probe'")" "10 2.0.0 new"
caught_up
equal "the standby follows again" "$(tick two) $(version two)" "10 2.0.0"

# --- Restores that fail ----------------------------------------------------------------
release 3.0.0 500                     # never answers its health check
BROKEN=$(git rev-parse HEAD)
git reset -q --hard HEAD~1; echo '# standby entry' >> infrastructure/postgres/pg_hba.conf
jq --arg c "$BROKEN" '.commit = $c' "$W/one/points/$MANUAL.json" > "$W/m" && cat "$W/m" > "$W/one/points/$MANUAL.json"
db one "UPDATE settings SET value = 'today' WHERE key = 'probe'"
ask restore "$MANUAL"
equal "a version that doesn't start is taken back" "$(tick one) $(version one) $(db one "SELECT value FROM settings WHERE key = 'probe'")" "10 2.0.0 today"
equal "and reported" "$(task) $(db one "SELECT error FROM restore_point_tasks WHERE status = 'failed' ORDER BY created_at DESC LIMIT 1")" \
  "restore failed The earlier version started but didn't answer. ClassGuard was put back as it was."

has_db() { [[ "$(docker exec rp-one-postgres psql -qtAU classguard postgres -c "SELECT count(*) FROM pg_database WHERE datname = '$1'")" == 1 ]]; }
for db in restoring before_restore; do   # killed while loading, and halfway the switch
  on one bash "$W/one/repo/infrastructure/restore-points/restore-points.sh" restore "$V1" >"$W/kill" 2>&1 &
  until has_db "classguard_$db"; do kill -0 $! || die "the restore ended early: $(tail -1 "$W/kill")"; done
  pkill -9 -f "$W/one/" || true; wait $! 2>/dev/null || true
  if [[ -d /run/systemd/system ]]; then
    for _ in $(seq 90); do [[ -f "$W/one/state/restore/state" ]] || break; sleep 1; done
  else
    on one bash "$W/one/state/restore/run.sh" run >>"$W/log" 2>&1 || die "recovery after a crash"
  fi
  equal "a crash with classguard_$db is taken back" "$(version one) $(db one "SELECT value FROM settings WHERE key = 'probe'") $(git log -1 --format=%s)" "2.0.0 today 2.0.0"
done

echo '// changed' >> backend/server.js
! script one restore "$V1" || die "restored over changed files"
grep -q 'changed by hand' "$W/log" && ok "refuses when files were changed by hand"
git checkout -q backend/server.js

ask delete "$MANUAL"
equal "delete" "$(tick one) $(task) $(ls "$W/one/points" | grep -c "$MANUAL.[dj][us]" || true)" "0 delete completed 0"
equal "keeps three automatic ones" "$(points)" 3

# --- Copies on the standby ----------------------------------------------------------------
held()   { ls "$W/$1/points" | grep 'json$' | sort | tr '\n' ' '; }
copied() { db one "SELECT state || ' ' || jsonb_array_length(points) FROM restore_point_copies WHERE node_id = 'two'"; }
caught_up; tick one >/dev/null; tick two >/dev/null
equal "the standby has every restore point" "$(held two)" "$(held one)"
equal "which the page can show" "$(copied)" "ok 3"
equal "the deleted one is gone there too" "$(ls "$W/two/points" | grep -c "$MANUAL.[dj][us]" || true)" 0
LAST=$(newest)
equal "the same bytes, for root only" "$(sha256sum < "$W/two/points/$LAST.dump") $(stat -c %a "$W/two/points/$LAST.dump")" "$(sha256sum < "$W/one/points/$LAST.dump") 600"

again() { rm -f "$W/two/points/$LAST".*; }
again; head -c 1000 "$W/one/points/$LAST.dump" > "$W/two/points/$LAST.dump.copying"
CLASSGUARD_COPY_CHUNK=$(( $(stat -c %s "$W/one/points/$LAST.dump") / 3 )) tick two >/dev/null; equal "an interrupted copy is finished" "$(copied) $(held two)" "ok 3 $(held one)"
if [[ -d /run/systemd/system ]]; then
  again; CLASSGUARD_COPY_INLINE="" tick two >/dev/null
  for _ in $(seq 30); do [[ -f "$W/two/points/$LAST.json" ]] && ! systemctl is-active -q classguard-restore-point-copy && break; sleep 1; done
  equal "also apart from the tick, as a systemd unit" "$(copied) $(held two)" "ok 3 $(held one)"
fi
again; head -c 1000 /dev/zero > "$W/two/points/$LAST.dump.copying"
equal "a copy that doesn't match is refused, without failing the tick" "$(tick two) $(copied) $(ls "$W/two/points" | grep -c "$LAST" || true)" "0 failed 2 0"
rm "$W/two/state/copy-mismatch"
docker stop -t 2 rp-one-postgres >/dev/null
equal "the primary being off doesn't fail the tick" "$(tick two)" 0
equal "and the reason is kept for the page" "$(jq -r .problem "$W/two/points/copy-status" | grep -c "isn't connected")" 1
docker start rp-one-postgres >/dev/null
caught_up
mv "$W/one/points" "$W/one/away"; mkdir "$W/one/points"; docker restart -t 2 rp-one-postgres >/dev/null
caught_up
tick two >/dev/null; equal "copies stay when the primary loses its files" "$(held two | wc -w)" 2
rm -rf "$W/one/points"; mv "$W/one/away" "$W/one/points"; docker restart -t 2 rp-one-postgres >/dev/null
caught_up
tick two >/dev/null; equal "and it catches up" "$(copied)" "ok 3"
sed -i 's/^DB_PASSWORD=.*/DB_PASSWORD=wrong/' "$W/two/repo/.env"; tick two >/dev/null
equal "a refused connection says so" "$(jq -r .problem "$W/two/points/copy-status" | grep -c 'password authentication failed')" 1
sed -i 's/^DB_PASSWORD=.*/DB_PASSWORD="test"/' "$W/two/repo/.env"; tick two >/dev/null
equal "and it clears, also with quotes in .env" "$(jq -r '"[" + .problem + "]"' "$W/two/points/copy-status")" "[]"

# --- The primary is lost: promote the standby and go back to one of its copies ---------------
docker rm -f rp-one-postgres rp-one-api >/dev/null
db two "SELECT pg_promote()" >/dev/null
cd "$W/two/repo"
db two "UPDATE settings SET value = 'after' WHERE key = 'probe'; INSERT INTO restore_point_tasks (kind, point_id) VALUES ('restore', '$V1')"
equal "the promoted server goes back to a copy" "$(tick two) $(version two) $(db two "SELECT value FROM settings WHERE key = 'probe'")" "10 1.0.0 old"
echo "All passed."
