#!/bin/bash
# Makes this server a standby of another one, after its admin clicked "Join
# Cluster" under High Availability. Runs every minute from the update watcher and
# does nothing while there is no such request (backend/src/services/clusterJoin.js).
#
# The copy of the primary's database is made while this server keeps working. Only
# then are the two exchanged, which takes about a minute. If this server doesn't
# work as a standby after that, everything goes back to how it was.
set -uo pipefail

REPO_DIR="${CLASSGUARD_DIR:-/opt/classguard}"
API="${CLASSGUARD_API:-http://localhost:3001}"
STATE_DIR="${CLASSGUARD_STATE_DIR:-/var/lib/classguard}"
SERVICES=(postgres redis api dns frontend kea)
DATA=classguard_postgres-data
COPY=classguard_postgres-joining   # the primary's database
OLD=classguard_postgres-before-join
ENV_OLD=.env.before-join
cd "$REPO_DIR" && [ -f .env ] || exit 0

env_value() { sed -nE "s/^$1=//p" .env | tail -1 | sed -E "s/^(['\"])(.*)\1\$/\2/"; }
# The header comes from a file descriptor, so that the secret isn't in the process list.
call() { curl -sf -m 10 -H @<(printf 'x-internal-secret: %s' "$(env_value INTERNAL_SECRET)") -H 'Content-Type: application/json' "$API/api/v1/ha/$1" "${@:2}"; }
report() { call join-report -d "$(jq -nc --arg k "$1" --arg v "$2" '{($k): $v}')" >/dev/null || true; }
say() { logger "ClassGuard cluster-join: $1" 2>/dev/null || true; echo "$1"; }
data_dir() { docker volume inspect -f '{{.Mountpoint}}' "$1"; }
# Puts one volume's folder in the place of another's. It's a single rename, so that a
# power cut can't leave half a database in each.
replace_dir() { rm -rf "${2:?}" && mv -T "$1" "$2" && sync; }
api_works() {
  for _ in $(seq 1 "${1:-40}"); do
    curl -sf -m 5 "$API/health" >/dev/null && return 0
    sleep "${CLASSGUARD_JOIN_PAUSE:-3}"
  done
  return 1
}

# Nothing was changed yet.
give_up() {
  docker volume rm "$COPY" "$OLD" >/dev/null 2>&1
  rm -f .env.join.*
  say "Not joined: $1"
  report error "$1"
  exit 1
}

# Back to this server's own database and settings.
go_back() {
  say "Going back: $1"
  docker compose down >/dev/null 2>&1
  if [ -e "$(data_dir "$OLD")/PG_VERSION" ]; then
    # Its own database must never be lost. The next run tries again.
    replace_dir "$(data_dir "$OLD")" "$(data_dir "$DATA")" || { say "This server's database couldn't be put back yet"; exit 1; }
  fi
  mv "$ENV_OLD" .env || exit 1
  rm -f .env.join.*
  docker volume rm "$COPY" "$OLD" >/dev/null 2>&1
  docker compose up -d >/dev/null 2>&1
  api_works
  report error "$1 This server works on its own again, as before."
  exit 1
}

# Not during an update or a restore, and they have to wait for this.
mkdir -p "$STATE_DIR"
exec 8>"$STATE_DIR/lock" || exit 0
flock -n 8 || exit 0

# The server was switched off halfway.
if [ -f "$ENV_OLD" ]; then go_back "Joining the cluster was interrupted."; fi

PLAN=$(call join-plan) || exit 0
[ "$(jq -r '.plan != null' <<< "$PLAN")" = "true" ] || exit 0
get() { jq -r ".plan.$1 // empty" <<< "$PLAN"; }
HOST=$(get host) SLOT=$(get slot)
# The API checked every value. These two end up in commands.
[[ "$HOST" =~ ^[A-Za-z0-9.-]+$ && "$SLOT" =~ ^[a-z0-9_]+$ ]] || give_up "The other server sent an address this server can't use."

say "Joining the cluster of $HOST"
report step connecting
IMAGE=$(docker compose config --images | grep timescaledb | head -n1)
# The primary's firewall lets a new server in within about a minute.
for try in $(seq 1 60); do
  docker run --rm "$IMAGE" pg_isready -q -t 3 -h "$HOST" -p 5432 && break
  [ "$try" -lt 60 ] || give_up "The primary's database at $HOST doesn't answer on port 5432. Check the network between the two servers, then make a new invite."
  sleep "${CLASSGUARD_JOIN_PAUSE:-3}"
done

report step copying
docker volume rm "$COPY" "$OLD" >/dev/null 2>&1
docker volume create "$COPY" >/dev/null && docker volume create "$OLD" >/dev/null || give_up "Docker couldn't make room for the copy."
ERRORS=$(PGPASSWORD=$(get password) docker run --rm -v "$COPY:/var/lib/postgresql/data" \
  -e PGPASSWORD -e PGSSLMODE=require -e PGCHANNELBINDING=require "$IMAGE" \
  pg_basebackup -h "$HOST" -p 5432 -U replicator -D /var/lib/postgresql/data -Fp -Xs -c fast -R -S "$SLOT" 2>&1) \
  || give_up "Copying the primary's database failed: $(tail -n1 <<< "$ERRORS")"

report step switching
sleep 3 # so that the page sees it
umask 077
{ cp -p .env .env.join.saved && sync && mv .env.join.saved "$ENV_OLD"; } || give_up "The settings file couldn't be saved."
# printf and a read loop, so that no value is ever part of a command.
set_env() {
  local tmp; tmp=$(mktemp .env.join.XXXXXX) || return 1
  chmod --reference="$ENV_OLD" "$tmp"; chown --reference="$ENV_OLD" "$tmp"
  grep -v "^$1=" .env > "$tmp"
  printf '%s=%s\n' "$1" "$2" >> "$tmp"
  mv "$tmp" .env
}
{
  set_env JWT_SECRET "$(get jwtSecret)" &&
  set_env DB_PASSWORD "$(get dbPassword)" &&
  set_env DATABASE_URL "postgresql://classguard:$(get dbPassword)@postgres:5432/classguard" &&
  set_env NODE_ID "$(get nodeId)" &&
  set_env NODE_ROLE standby &&
  set_env RUN_CRON_JOBS false
} || go_back "The settings couldn't be written."
if [ -n "$(get extensionKey)" ]; then set_env EXTENSION_SIGNING_KEY "$(get extensionKey)" || go_back "The settings couldn't be written."; fi
if [ -n "$(env_value EXTENSION_SIGNING_KEY)" ]; then SERVICES+=(extension-builder); fi

docker compose down >/dev/null 2>&1 || go_back "ClassGuard couldn't be stopped."
replace_dir "$(data_dir "$DATA")" "$(data_dir "$OLD")" && replace_dir "$(data_dir "$COPY")" "$(data_dir "$DATA")" \
  || go_back "The databases couldn't be exchanged."
timeout 300 docker compose up -d "${SERVICES[@]}" >/dev/null 2>&1 || go_back "ClassGuard didn't start with the copied database."
api_works || go_back "ClassGuard didn't start with the copied database."
STREAMING=""
for _ in $(seq 1 20); do
  STREAMING=$(docker exec classguard-postgres psql -U classguard classguard -XtAc "SELECT status FROM pg_stat_wal_receiver" 2>/dev/null)
  [ "$STREAMING" = "streaming" ] && break
  sleep "${CLASSGUARD_JOIN_PAUSE:-3}"
done
[ "$STREAMING" = "streaming" ] || go_back "The database copy doesn't follow the primary."

rm -f "$ENV_OLD"
docker volume rm "$COPY" "$OLD" >/dev/null 2>&1
say "This server is now a standby of $HOST"
