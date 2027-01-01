#!/usr/bin/env bash
# =============================================================================
# Restore points: a full copy of the database plus the exact ClassGuard version
# it belongs to, kept on the primary server so an update can be taken back.
#
#   sudo bash restore-points.sh list
#   sudo bash restore-points.sh create [note]
#   sudo bash restore-points.sh restore <id>
#   sudo bash restore-points.sh delete <id>
#
# install.sh makes one before every update. The Backup & Restore page queues
# the same commands in restore_point_tasks, and update-watcher.sh runs them
# from its once-a-minute tick. This talks to Postgres directly rather than to
# the API, so it also works when an update has broken the API.
#
# How a restore works. Nothing is replaced until everything needed is ready:
#   1. make a new restore point, so the restore itself can be undone
#   2. build the older version's containers
#   3. load the older database next to the current one
#   4. stop the API, swap the two databases by name, start the older version
#   5. check that it answers, then drop the replaced database
# If any step fails, or the server restarts halfway, undo() puts back the
# version, containers and database that were there before.
#
# Servers with a standby: the database change reaches it through replication.
# The code doesn't, so step 5 leaves a marker in the settings table, and the
# standby's own tick switches to the same version when it sees it. That also
# covers a standby that was off at the time.
#
# Copies on the standbys. So that restore points outlive the primary, every
# standby fetches them into its own POINT_DIR (cmd_copy). It reads them through
# the primary's Postgres, which already lets in the standbys and nobody else:
# always encrypted, and with both sides proving they know the database password.
# This needs no extra port, account or key. A standby that is promoted finds
# its copies where a primary expects its own restore points, so they can be
# restored like any other. Deleting one leaves an empty <id>.deleted behind,
# which is what tells the standbys to drop theirs. A file that is merely
# missing on the primary stays on the standbys, in case its disk was lost.
# =============================================================================
set -Eeuo pipefail

SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
REPO_DIR="${CLASSGUARD_DIR:-$(dirname "$(dirname "$(dirname "$SELF")")")}"
POINT_DIR="${RESTORE_POINT_DIR:-/var/backups/classguard/restore-points}"
STATE_DIR="${CLASSGUARD_STATE_DIR:-/var/lib/classguard}"
STATE_FILE="$STATE_DIR/restore/state"
STAGE_FILE="$STATE_DIR/restore/stage"
ERROR_FILE="$STATE_DIR/restore/error"
COMMIT_FILE="$STATE_DIR/installed-commit"      # what the running containers were built from
FOLLOWED_FILE="$STATE_DIR/followed-restore"    # last marker this standby acted on
UNIT=classguard-restore.service

KEEP_AUTOMATIC=3        # manual ones stay until someone deletes them
RESERVE_KB=$((2 * 1024 * 1024))
PG="${CLASSGUARD_PG:-classguard-postgres}"      # the overrides are for test.sh
API="${CLASSGUARD_API:-classguard-api}"
KEA="${CLASSGUARD_KEA:-classguard-kea}"
API_TRIES="${CLASSGUARD_API_TRIES:-60}"
OLD_DB=classguard_before_restore
NEW_DB=classguard_restoring
COPY_UNIT=classguard-restore-point-copy
SHARED_DIR=/restore-points                     # POINT_DIR inside the Postgres container
CHUNK="${CLASSGUARD_COPY_CHUNK:-16777216}"       # with a second's rest after each: about 10 MB/s
PG_HBA=infrastructure/postgres/pg_hba.conf     # tracked, but the API edits it

TASK="${TASK:-}"

log()  { echo "[restore-points] $*"; }
fail() {
  echo -e "\033[0;31m[ERROR]\033[0m $*" >&2
  mkdir -p "$STATE_DIR/restore"
  echo "$*" > "$ERROR_FILE"
  exit 1
}

# One SQL command, or a script on stdin.
sql()        { docker exec "$PG" psql -X -qtA -v ON_ERROR_STOP=1 -U classguard -d "${DB:-classguard}" -c "$1" </dev/null; }
sql_script() { docker exec -i "$PG" psql -X -qtA -v ON_ERROR_STOP=1 -U classguard -d "${DB:-classguard}" "$@"; }

has_table()  { [[ "$(sql "SELECT to_regclass('public.$1') IS NOT NULL")" == t ]]; }
has_db()     { [[ "$(DB=postgres sql "SELECT count(*) FROM pg_database WHERE datname = '$1'")" == 1 ]]; }
is_standby() { [[ "$(DB=postgres sql "SELECT pg_is_in_recovery()")" == t ]]; }

lock() {
  [[ -z "${CLASSGUARD_LOCKED:-}" ]] || return 0
  mkdir -p "$STATE_DIR"
  exec 9>"$STATE_DIR/lock"
  flock -w "${1:-5}" 9 || fail "Another update, backup or restore is running on this server. Try again when it has finished."
}

# --- Progress of a task queued on the Backup & Restore page -------------------
task_step() {
  log "step: $1"
  [[ -n "$TASK" ]] || return 0
  sql_script -v id="$TASK" -v step="$1" <<< \
    "UPDATE restore_point_tasks SET status = 'in_progress', step = :'step', started_at = COALESCE(started_at, NOW()) WHERE id = :'id'" || true
}
task_end() { # status [error]
  [[ -n "$TASK" ]] || return 0
  sql_script -v id="$TASK" -v status="$1" -v error="${2:-}" <<< \
    "UPDATE restore_point_tasks SET status = :'status', error = NULLIF(:'error', ''), completed_at = NOW() WHERE id = :'id'" || true
}

# --- Which code is installed --------------------------------------------------
version_at()      { git -C "$REPO_DIR" show "$1:backend/package.json" 2>/dev/null | jq -r .version; }
running_version() { docker cp "$API:/app/package.json" - 2>/dev/null | tar -xO 2>/dev/null | jq -r .version; }

# The commit the running containers were built from. By the time an update makes
# its restore point, git already has the new version checked out, so HEAD isn't
# it. Falls back to the newest commit with the running version, for the update
# to 0.43 and for servers updated by hand. Prints nothing if unknown.
installed_commit() {
  local running commit
  running=$(running_version) || running=""
  commit=$(cat "$COMMIT_FILE" 2>/dev/null) || commit=""
  if [[ -n "$commit" ]] && { [[ -z "$running" ]] || [[ "$(version_at "$commit")" == "$running" ]]; }; then
    echo "$commit"
    return 0
  fi
  [[ -n "$running" ]] || return 0
  while read -r commit; do
    if [[ "$(version_at "$commit")" == "$running" ]]; then echo "$commit"; return 0; fi
  done < <(git -C "$REPO_DIR" rev-list --max-count=500 HEAD 2>/dev/null)
}

# Things a database copy can't move between, so an automatic restore refuses.
postgres_image() { git -C "$REPO_DIR" show "$1:docker-compose.yml" | sed -nE 's/.*image: *(timescale[^[:space:]]*).*/\1/p'; }
kea_version()    { git -C "$REPO_DIR" show "$1:infrastructure/kea/Dockerfile" | sed -n 's/^ARG KEA_VERSION=//p'; }

free_kb() { df -Pk "$1" | awk 'NR==2 {print $4}'; }
db_kb()   { sql "SELECT pg_database_size('classguard') / 1024"; }
mb()      { echo "$(( $1 / 1024 )) MB"; }

# --- The files: <id>.dump and <id>.json ---------------------------------------
valid_id()     { [[ "$1" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]; }
point_exists() { valid_id "$1" && [[ -f "$POINT_DIR/$1.json" && -f "$POINT_DIR/$1.dump" ]]; }
points()       { find "$POINT_DIR" -maxdepth 1 -name '*.json' -printf '%f\n' 2>/dev/null | sed 's/\.json$//' | sort -r; }
remove_point() {
  valid_id "$1" || return 0
  rm -f "${POINT_DIR:?}/$1.json" "${POINT_DIR:?}/$1.dump" "${POINT_DIR:?}/$1.dump.copying"
  touch "$POINT_DIR/$1.deleted"
}

find_twin() { # from-commit to-version
  local id
  for id in $(points); do
    if jq -e --arg c "$1" --arg t "$2" '.reason == "update" and .commit == $c and .to_version == $t' "$POINT_DIR/$id.json" >/dev/null 2>&1; then
      echo "$id"
      return 0
    fi
  done
}

# Keep the newest automatic ones, and the one just restored (POINT).
prune() {
  local id kept=0
  for id in $(points); do
    [[ "$(jq -r .reason "$POINT_DIR/$id.json" 2>/dev/null)" != manual ]] || continue
    kept=$((kept + 1))
    if (( kept > KEEP_AUTOMATIC )) && [[ "$id" != "${POINT:-}" ]]; then
      log "Removing old automatic restore point $id"
      remove_point "$id"
    fi
  done
}

# =============================================================================
# create: reason is update, manual or restore
# =============================================================================
cmd_create() {
  local reason="$1" note="${2:-}" to_version="" twin="" id commit version need free migrations size sha
  if is_standby; then
    [[ "$reason" != update ]] || { log "Standby: the primary makes the restore point."; return 0; }
    fail "Restore points are made on the primary server. This one is a standby."
  fi
  has_table schema_migrations || { log "No database yet, nothing to back up."; return 0; }

  commit=$(installed_commit)
  if [[ -n "$commit" ]]; then version=$(version_at "$commit"); else version=$(running_version || echo unknown); fi
  migrations=$(sql "SELECT count(*) FROM schema_migrations")
  mkdir -p "$POINT_DIR"
  # Also what is left of a copy, if this server was a standby until now.
  find "$POINT_DIR" -maxdepth 1 \( -name '*.partial' -o -name '*.copying' -o -name '*.deleted' -mtime +365 \) -delete

  if [[ "$reason" == update ]]; then
    if [[ -n "$commit" && "$commit" == "$(git -C "$REPO_DIR" rev-parse HEAD)" ]]; then
      log "Version $version is already installed, so no restore point is needed."
      return 0
    fi
    # An earlier attempt at this same update. If it already changed the
    # database, its restore point is the only good one: keep it. Otherwise
    # take a fresh one and drop the older.
    to_version=$(version_at HEAD)
    twin=$(find_twin "$commit" "$to_version")
    if [[ -n "$twin" && "$(jq -r .migrations "$POINT_DIR/$twin.json")" != "$migrations" ]]; then
      log "This update was started before. Keeping the restore point from then ($twin)."
      return 0
    fi
  fi

  need=$(( $(db_kb) / 2 + RESERVE_KB )); free=$(free_kb "$POINT_DIR")
  (( free > need )) || fail "Not enough disk space for a restore point: $(mb "$free") free, about $(mb "$need") needed. Delete old restore points or free up space, then try again. Nothing was changed."

  id=$(date -u +%Y%m%dT%H%M%SZ)
  local dump="$POINT_DIR/$id.dump"
  log "Saving version $version and its database as $id..."
  # The dump holds everything in the database, so only root may read it.
  if ! ( umask 077; docker exec "$PG" pg_dump -U classguard -Fc classguard > "$dump.partial" 2> "$dump.log.partial" ); then
    tail -5 "$dump.log.partial" >&2
    find "$POINT_DIR" -maxdepth 1 -name '*.partial' -delete
    fail "Saving the database failed. Nothing was changed."
  fi
  # Read it back completely: a copy that can't be read is not a backup.
  if ! docker exec -i "$PG" pg_restore -f /dev/null < "$dump.partial"; then
    find "$POINT_DIR" -maxdepth 1 -name '*.partial' -delete
    fail "The saved copy of the database couldn't be read back. Nothing was changed."
  fi
  size=$(stat -c %s "$dump.partial")
  sha=$(sha256sum < "$dump.partial" | cut -d' ' -f1)
  mv "$dump.partial" "$dump"

  jq -n --arg id "$id" --arg reason "$reason" --arg note "$note" --arg version "$version" \
        --arg commit "$commit" --arg to "$to_version" --arg server "$(hostname)" --arg sha "$sha" \
        --argjson size "$size" --argjson migrations "$migrations" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
        '{id: $id, created_at: $at, reason: $reason, note: $note, version: $version, commit: $commit,
          to_version: $to, server: $server, size: $size, sha256: $sha, migrations: $migrations}' > "$dump.json.partial"
  chmod 644 "$dump.json.partial"
  mv "$dump.json.partial" "$POINT_DIR/$id.json"
  find "$POINT_DIR" -maxdepth 1 -name '*.partial' -delete

  [[ -z "$twin" ]] || remove_point "$twin"
  # A restore may still fail and drop this one again, so it prunes when it's done.
  [[ "$reason" == restore ]] || prune
  log "Saved $id ($(mb $((size / 1024))))."
  CREATED_ID="$id"
}

cmd_list() {
  local id
  for id in $(points); do
    jq -r '[.id, "version " + .version, (.size / 1048576 | floor | tostring) + " MB", .reason, .note] | join("  ")' "$POINT_DIR/$id.json"
  done
}

cmd_delete() {
  valid_id "$1" || fail "There is no restore point $1."
  ! is_standby || fail "Delete it on the primary server. The standbys then delete their copies."
  remove_point "$1"   # may exist on a standby only
  log "Deleted $1"
}

# =============================================================================
# restore <id>: everything that can be checked first, then hand over to `run`
# =============================================================================
cmd_restore() {
  local id="$1" commit need free
  [[ ! -f "$STATE_FILE" ]] || fail "A restore is already running."
  ! is_standby || fail "Restore on the primary server. This one is a standby, and follows by itself. If the primary is lost, first make this server the primary under High Availability."
  point_exists "$id" || fail "There is no restore point $id."
  cd "$REPO_DIR"

  commit=$(jq -r .commit "$POINT_DIR/$id.json")
  [[ -z "$commit" ]] || git cat-file -e "$commit^{commit}" 2>/dev/null || git fetch -q origin || true
  if [[ -z "$commit" ]] || ! git cat-file -e "$commit^{commit}" 2>/dev/null; then
    fail "The code for this restore point isn't on this server, so it can't be restored automatically. The database copy is $POINT_DIR/$id.dump. See section 8 of DEPLOYMENT.md."
  fi
  tree_is_clean || fail "Files in $REPO_DIR were changed by hand, and a restore would overwrite them. Commit or remove those changes first (git status shows them)."
  [[ "$(postgres_image "$commit")" == "$(postgres_image HEAD)" ]] \
    || fail "This restore point uses a different database server version, so it can't be restored automatically. See section 8 of DEPLOYMENT.md."
  [[ "$(kea_version "$commit")" == "$(kea_version HEAD)" ]] \
    || fail "This restore point uses a different DHCP server version, so it can't be restored automatically. See section 8 of DEPLOYMENT.md."
  # Room for the safety copy and for a second database.
  need=$(( $(db_kb) * 2 + RESERVE_KB )); free=$(free_kb "$POINT_DIR")
  (( free > need )) || fail "Not enough disk space to restore: $(mb "$free") free, about $(mb "$need") needed. Nothing was changed."

  task_step backup
  CREATED_ID=""
  cmd_create restore "Before going back to $(jq -r .version "$POINT_DIR/$id.json")"

  mkdir -p "$STATE_DIR/restore"
  rm -f "$ERROR_FILE"
  # The checkout replaces this very file, so run from a copy outside it.
  cp "$SELF" "$STATE_DIR/restore/run.sh"
  echo new > "$STAGE_FILE"
  printf 'POINT=%q\nTASK=%q\nTARGET=%q\nORIGINAL=%q\nSAFETY=%q\nREPO_DIR=%q\nPOINT_DIR=%q\nPG=%q\nAPI=%q\nAPI_TRIES=%q\n' \
    "$id" "$TASK" "$commit" "$(git rev-parse HEAD)" "$CREATED_ID" "$REPO_DIR" "$POINT_DIR" "$PG" "$API" "$API_TRIES" > "$STATE_FILE"
  exec 9>&-   # `run` takes the lock itself

  # As a systemd unit it is picked up again after a crash or a reboot.
  if [[ -d /run/systemd/system ]]; then
    cat > "/etc/systemd/system/$UNIT" <<UNITFILE
[Unit]
Description=ClassGuard restore (removes itself when finished)
After=docker.service
Before=classguard-update-watcher.service
StartLimitIntervalSec=0

[Service]
Type=oneshot
Environment=HOME=/root CLASSGUARD_STATE_DIR=$STATE_DIR
ExecStart=/bin/bash $STATE_DIR/restore/run.sh run
Restart=on-failure
RestartSec=30

[Install]
WantedBy=multi-user.target
UNITFILE
    systemctl daemon-reload
    systemctl enable "$UNIT" >/dev/null 2>&1
    systemctl start "$UNIT" || true
  else
    CLASSGUARD_STATE_DIR="$STATE_DIR" bash "$STATE_DIR/restore/run.sh" run || true
  fi
  [[ ! -s "$ERROR_FILE" ]] || { echo "Not restored: $(cat "$ERROR_FILE")" >&2; return 1; }
}

tree_is_clean() { [[ -z "$(git status --porcelain | grep -v " $PG_HBA\$" || true)" ]]; }

# Move the checkout to a commit, keeping the replication entries in pg_hba.conf.
checkout_code() {
  local hba
  hba=$(cat "$PG_HBA")
  git reset -q --hard "$1"
  [[ "$(cat "$PG_HBA")" == "$hba" ]] || printf '%s\n' "$hba" > "$PG_HBA"
}

project_images() { docker compose config --images | sort -u; }
kept_name()      { local n="${1%%@*}"; n="${n##*/}"; echo "classguard-kept/${n%%:*}:before-restore"; }

# --- run: started by the unit, also after a crash or reboot --------------------
cmd_run() {
  [[ -f "$STATE_FILE" ]] || { remove_unit; return 0; }
  load_state
  lock 60
  wait_for_postgres
  case "$(cat "$STAGE_FILE")" in
    new)
      echo running > "$STAGE_FILE"
      # A separate process, because `set -e` is off inside an `if`.
      if CLASSGUARD_LOCKED=1 bash "$SELF" _switch; then
        echo "done" > "$STAGE_FILE"
        finish
      else
        [[ -s "$ERROR_FILE" ]] || echo "The restore stopped because of an unexpected error." > "$ERROR_FILE"
        echo undo > "$STAGE_FILE"
        undo
      fi ;;
    done) finish ;;
    *)
      [[ -s "$ERROR_FILE" ]] || echo "The restore was interrupted." > "$ERROR_FILE"
      echo undo > "$STAGE_FILE"
      undo ;;
  esac
}

load_state() {
  # shellcheck disable=SC1090
  source "$STATE_FILE"
  cd "$REPO_DIR"
}

wait_for_postgres() {
  docker start "$PG" >/dev/null
  for _ in $(seq 1 60); do
    docker exec "$PG" pg_isready -q -U classguard && return 0
    sleep 2
  done
  fail "The database server didn't start."
}

wait_for_api() {
  for _ in $(seq 1 "$API_TRIES"); do
    docker exec "$API" wget -qO- http://localhost:3001/health >/dev/null 2>&1 && return 0
    sleep 3
  done
  return 1
}

cmd_switch() {
  load_state

  task_step build
  local image
  for image in $(project_images); do
    if docker image inspect "$image" >/dev/null 2>&1; then docker tag "$image" "$(kept_name "$image")"; fi
  done
  checkout_code "$TARGET"
  docker compose build --parallel || fail "Building the earlier version failed."

  task_step load
  DB=postgres sql "DROP DATABASE IF EXISTS $NEW_DB WITH (FORCE)"
  DB=postgres sql "CREATE DATABASE $NEW_DB"
  # TimescaleDB has to be told before and after, or rows go missing.
  DB=$NEW_DB sql "CREATE EXTENSION IF NOT EXISTS timescaledb"
  DB=$NEW_DB sql "SELECT timescaledb_pre_restore()" >/dev/null
  docker exec -i "$PG" pg_restore -U classguard -d "$NEW_DB" --exit-on-error < "$POINT_DIR/$POINT.dump" \
    || fail "Loading the saved database failed."
  DB=$NEW_DB sql "SELECT timescaledb_post_restore()" >/dev/null
  adapt_database

  task_step swap
  docker stop "$API" >/dev/null 2>&1 || true
  rename_db classguard "$OLD_DB"
  rename_db "$NEW_DB" classguard
  DB=postgres sql "ALTER DATABASE classguard ALLOW_CONNECTIONS true"

  # Versions before 0.68 read the DHCP leases from the database.
  if ! grep -q leases-to-database infrastructure/kea/entrypoint.sh && docker exec "$KEA" grep -q leases-to-database /entrypoint.sh 2>/dev/null; then
    docker exec "$KEA" /entrypoint.sh leases-to-database || fail "The list of addresses that devices use couldn't be handed to the earlier version."
  fi
  timeout 300 docker compose up -d --remove-orphans || fail "The earlier version didn't start."
  wait_for_api || fail "The earlier version started but didn't answer."
}

# A database can only be renamed with nobody connected. TimescaleDB's own
# workers count too, so keep new connections out and close the rest.
rename_db() {
  DB=postgres sql "ALTER DATABASE $1 ALLOW_CONNECTIONS false"
  for _ in $(seq 1 20); do
    DB=postgres sql "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = '$1'" >/dev/null
    DB=postgres sql "ALTER DATABASE $1 RENAME TO $2" 2>/dev/null && return 0
    sleep 1
  done
  fail "The database was still in use and couldn't be replaced."
}

# What must not go back in time: which servers exist and who is primary,
# whether Passive or Dry Run Mode is on (blocking must not start by surprise),
# which update channel the servers follow, and work that was queued when the copy
# was made. An update that was running then would start again and undo the restore.
adapt_database() {
  local nodes dry_run channel
  nodes=$(sql "SELECT COALESCE(json_agg(n), '[]') FROM nodes n")
  dry_run=$(sql "SELECT value FROM settings WHERE key = 'dry_run_state'")
  channel=$(sql "SELECT value FROM settings WHERE key = 'update_channel'")
  # shellcheck disable=SC2016
  { printf 'CREATE TEMP TABLE live_nodes AS SELECT * FROM json_populate_recordset(NULL::nodes, $nodes$%s$nodes$);\n' "$nodes"
    cat <<'SQL'
DELETE FROM nodes n WHERE NOT EXISTS (SELECT 1 FROM live_nodes l WHERE l.id = n.id);
UPDATE nodes n SET node_id = l.node_id, hostname = l.hostname, ip = l.ip, role = l.role, ha_role = l.ha_role,
                   api_url = l.api_url, is_active = l.is_active, last_seen = l.last_seen
  FROM live_nodes l WHERE l.id = n.id;
INSERT INTO nodes SELECT * FROM live_nodes l WHERE NOT EXISTS (SELECT 1 FROM nodes n WHERE n.id = l.id);

DELETE FROM update_schedule WHERE status IN ('pending', 'in_progress');
DELETE FROM settings WHERE key IN ('pending_promotion_env_update', 'restored_code', 'dry_run_state', 'update_channel');
INSERT INTO settings (key, value) SELECT 'dry_run_state', :'dry_run' WHERE :'dry_run' <> '';
INSERT INTO settings (key, value) SELECT 'update_channel', :'channel' WHERE :'channel' <> '';
DO $$ BEGIN
  IF to_regclass('public.restore_point_tasks') IS NOT NULL THEN
    -- Usually the very backup this copy came from.
    UPDATE restore_point_tasks SET completed_at = NOW(),
      status = CASE kind WHEN 'create' THEN 'completed' ELSE 'failed' END,
      error  = CASE kind WHEN 'create' THEN NULL ELSE 'Replaced by a restore' END
      WHERE status IN ('pending', 'in_progress');
  END IF;
END $$;
SQL
  } | DB=$NEW_DB sql_script -1 -v dry_run="$dry_run" -v channel="$channel" || fail "The saved database couldn't be prepared."
}

# --- After a successful switch. Safe to repeat. ----------------------------------
finish() {
  wait_for_postgres   # the other version may have restarted it
  local version; version=$(jq -r .version "$POINT_DIR/$POINT.json")
  echo "$TARGET" > "$COMMIT_FILE"
  sql_script -v node="$(node_id)" -v version="$version" -v point="$POINT" -v safety="$SAFETY" -v commit="$TARGET" <<'SQL'
INSERT INTO update_schedule (node_id, target_version, scheduled_at, status, completed_at, log)
  SELECT :'node', :'version', NOW(), 'completed', NOW(), 'Restored from ' || :'point'
  WHERE NOT EXISTS (SELECT 1 FROM update_schedule WHERE log = 'Restored from ' || :'point' AND completed_at > NOW() - INTERVAL '1 hour');
INSERT INTO settings (key, value, updated_at)
  SELECT 'restored_code', json_build_object('id', :'safety', 'commit', :'commit')::text, NOW()
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
SQL
  if has_table restore_point_tasks; then
    sql_script -v point="$POINT" -v version="$version" <<'SQL'
INSERT INTO restore_point_tasks (kind, point_id, version, status, started_at, completed_at)
  VALUES ('restore', :'point', :'version', 'completed', NOW(), NOW());
SQL
  fi
  DB=postgres sql "DROP DATABASE IF EXISTS $OLD_DB WITH (FORCE)"
  rm -f "$ERROR_FILE"
  prune
  clean_up
  log "Restored version $version. The state from just before is restore point $SAFETY."
}

# A value from .env, without the quotes Docker Compose also leaves out.
env_value() { sed -nE "s/^$1=//p" "$REPO_DIR/.env" | tail -1 | sed -E "s/^(['\"])(.*)\1\$/\2/"; }
node_id()   { local id; id=$(env_value NODE_ID); echo "${id:-classguard-1}"; }

# --- Put everything back as it was. Safe to repeat. ------------------------------
undo() {
  local image reason; reason=$(cat "$ERROR_FILE")
  log "Restore failed ($reason). Putting everything back..."
  checkout_code "$ORIGINAL"
  for image in $(project_images); do
    if docker image inspect "$(kept_name "$image")" >/dev/null 2>&1; then docker tag "$(kept_name "$image")" "$image"; fi
  done
  if has_db "$OLD_DB"; then
    docker stop "$API" >/dev/null 2>&1 || true
    DB=postgres sql "DROP DATABASE IF EXISTS classguard WITH (FORCE)"
    rename_db "$OLD_DB" classguard
  fi
  DB=postgres sql "ALTER DATABASE classguard ALLOW_CONNECTIONS true"
  DB=postgres sql "DROP DATABASE IF EXISTS $NEW_DB WITH (FORCE)"
  timeout 300 docker compose up -d --remove-orphans
  docker restart "$KEA" >/dev/null 2>&1 || true   # gives out addresses again, see cmd_switch
  wait_for_postgres
  wait_for_api || log "ClassGuard was put back but isn't answering yet. Check: docker compose logs api"
  task_end failed "$reason ClassGuard was put back as it was."
  # Nothing changed, so it's of no use, and it would push out an older one.
  [[ -z "$SAFETY" ]] || remove_point "$SAFETY"
  clean_up
  echo "$reason ClassGuard was put back as it was." > "$ERROR_FILE"
}

clean_up() {
  docker images --format '{{.Repository}}:{{.Tag}}' --filter 'reference=classguard-kept/*' | xargs -r docker rmi >/dev/null 2>&1 || true
  rm -f "$STATE_FILE" "$STAGE_FILE"
  remove_unit
}

remove_unit() {
  [[ -f "/etc/systemd/system/$UNIT" ]] || return 0
  systemctl disable "$UNIT" >/dev/null 2>&1 || true
  rm -f "/etc/systemd/system/$UNIT"
  systemctl daemon-reload || true
}

# =============================================================================
# tick: once a minute from update-watcher.sh. Exits 10 when the code on disk
# was replaced, so the caller stops instead of reading on in a changed file.
# =============================================================================
cmd_tick() {
  local row kind point note status
  [[ ! -f "$STATE_FILE" ]] || return 10
  docker exec "$PG" pg_isready -q -U classguard 2>/dev/null || return 0
  if is_standby; then start_copy; follow_primary; return; fi
  share_points
  has_table restore_point_tasks || return 0

  row=$(sql "SELECT row_to_json(t) FROM restore_point_tasks t WHERE status IN ('pending', 'in_progress') ORDER BY created_at LIMIT 1")
  [[ -n "$row" ]] || return 0
  TASK=$(jq -r .id <<< "$row"); kind=$(jq -r .kind <<< "$row"); status=$(jq -r .status <<< "$row")
  point=$(jq -r '.point_id // ""' <<< "$row"); note=$(jq -r '.note // ""' <<< "$row")
  export TASK

  # A restore that got past its checks has a state file, and its unit deals with it.
  if [[ "$kind" == restore && "$status" == in_progress ]]; then
    task_end failed "The restore was interrupted before it changed anything."
    return 0
  fi

  rm -f "$ERROR_FILE"
  case "$kind" in
    create)  task_step backup; set -- create "$note" ;;
    delete)  task_step delete; set -- delete "$point" ;;
    restore) task_step backup; set -- restore "$point" ;;
    *)       task_end failed "Unknown task"; return 0 ;;
  esac
  if bash "$SELF" "$@"; then
    [[ "$kind" == restore ]] || task_end completed
  elif [[ "$(sql "SELECT status FROM restore_point_tasks WHERE id = '$TASK'")" == in_progress ]]; then
    task_end failed "$(cat "$ERROR_FILE" 2>/dev/null || echo 'It stopped because of an unexpected error.')"
  fi
  [[ "$kind" != restore ]] || return 10
}

# The primary was restored: run the same version here. The database already
# arrived through replication.
follow_primary() {
  local marker id commit before
  marker=$(sql "SELECT value FROM settings WHERE key = 'restored_code'" 2>/dev/null) || return 0
  [[ -n "$marker" ]] || return 0
  id=$(jq -r .id <<< "$marker"); commit=$(jq -r .commit <<< "$marker")
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || return 0
  [[ "$id" != "$(cat "$FOLLOWED_FILE" 2>/dev/null)" ]] || return 0
  mkdir -p "$STATE_DIR/restore"
  if [[ "$(installed_commit)" == "$commit" ]]; then echo "$id" > "$FOLLOWED_FILE"; return 0; fi

  log "The primary was restored. Switching this standby to the same version ($commit)."
  cd "$REPO_DIR"
  before=$(git rev-parse HEAD)
  # From a copy: the checkout replaces this file.
  cp "$SELF" "$STATE_DIR/restore/follow.sh"
  CLASSGUARD_DIR="$REPO_DIR" CLASSGUARD_STATE_DIR="$STATE_DIR" \
    bash "$STATE_DIR/restore/follow.sh" _follow "$id" "$commit" || log "Didn't finish. Trying again in a minute."
  [[ "$(git rev-parse HEAD)" == "$before" ]] || return 10
}

cmd_follow() {
  cd "$REPO_DIR"
  lock
  git cat-file -e "$2^{commit}" 2>/dev/null || git fetch -q origin
  tree_is_clean || fail "Files in $REPO_DIR were changed by hand, so this standby can't switch to the primary's version."
  checkout_code "$2"
  docker compose build --parallel
  # The same services install.sh starts on a standby. Before version 0.68 that
  # was without DHCP, and a leftover Kea would go on giving out addresses.
  local services=(redis api dns frontend)
  if grep -q 'redis api dns frontend kea' install.sh; then services+=(kea); else docker compose rm -sf kea || true; fi
  if [[ -n "$(env_value EXTENSION_SIGNING_KEY)" ]]; then services+=(extension-builder); fi
  timeout 300 docker compose up -d --remove-orphans "${services[@]}"
  wait_for_api
  echo "$2" > "$COMMIT_FILE"
  echo "$1" > "$FOLLOWED_FILE"
}

# =============================================================================
# Copies on the standbys
# =============================================================================

# Primary: let Postgres read the files, so it can pass them on to the standbys.
share_points() {
  [[ -n "$(find "$POINT_DIR" -maxdepth 1 -name '*.dump' -perm 600 2>/dev/null)" ]] || return 0
  local gid; gid=$(docker exec "$PG" id -g postgres)
  find "$POINT_DIR" -maxdepth 1 -name '*.dump' -perm 600 -exec chgrp "$gid" {} + -exec chmod 640 {} +
}

# Apart from the tick, because a large copy takes a while and must not hold up
# updates, and with the lowest priority for CPU and disk. Only one runs at a time.
start_copy() {
  if [[ -d /run/systemd/system && -z "${CLASSGUARD_COPY_INLINE:-}" ]]; then
    systemctl is-active -q "$COPY_UNIT" || systemd-run --quiet --collect --unit="$COPY_UNIT" \
      -p Nice=19 -p CPUWeight=10 -p IOWeight=10 -p IOSchedulingClass=idle \
      --setenv=CLASSGUARD_DIR="$REPO_DIR" --setenv=CLASSGUARD_STATE_DIR="$STATE_DIR" --setenv=RESTORE_POINT_DIR="$POINT_DIR" \
      --setenv=CLASSGUARD_PG="$PG" \
      /bin/bash "$SELF" _copy || true
  else
    bash "$SELF" _copy || true
  fi
}

# SQL on stdin, run on the primary. channel_binding makes sure it really is the
# primary, since its certificate is self-signed.
on_primary() {
  timeout 120 docker exec -i -e PGPASSWORD -e PGOPTIONS='-c statement_timeout=90s' "$PG" \
    psql "host='$PRIMARY_HOST' port=$PRIMARY_PORT user=classguard dbname=classguard sslmode=require channel_binding=require connect_timeout=10" \
    -X -qtA -v ON_ERROR_STOP=1 "$@"
}

# What the Backup & Restore page shows about this server. The table is only
# there once the primary runs a version that has it.
report() { # ok|copying|failed [point] [bytes copied] [error]
  local have
  have=$(for id in $(points); do cat "$POINT_DIR/$id.json"; done | jq -sc .)
  on_primary -v node="$(node_id)" -v state="$1" -v point="${2:-}" -v bytes="${3:-0}" -v error="${4:-}" -v points="$have" <<'SQL' || true
INSERT INTO restore_point_copies (node_id, points, state, point_id, copied_bytes, error, updated_at)
  VALUES (:'node', :'points', :'state', NULLIF(:'point', ''), :'bytes', NULLIF(:'error', ''), NOW())
  ON CONFLICT (node_id) DO UPDATE SET points = EXCLUDED.points, state = EXCLUDED.state, point_id = EXCLUDED.point_id,
    copied_bytes = EXCLUDED.copied_bytes, error = EXCLUDED.error, updated_at = NOW();
SQL
}

# For problems that keep this server from reporting to the primary's database.
# Its API reads the file and passes the text on (copyProblem in
# backend/src/services/restorePoints.js). Written on every run, so an old file
# means that this doesn't run anymore.
note_status() { # [problem]
  [[ -z "${1:-}" ]] || log "$1"
  jq -n --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg problem "${1:-}" '{at: $at, problem: $problem}' > "$POINT_DIR/copy-status.tmp"
  chmod 644 "$POINT_DIR/copy-status.tmp"
  mv "$POINT_DIR/copy-status.tmp" "$POINT_DIR/copy-status"
}

cmd_copy() {
  local source listing id point problem="" failed="" kept=0 mismatch="$STATE_DIR/copy-mismatch"
  mkdir -p "$STATE_DIR" "$POINT_DIR"
  exec 8>"$STATE_DIR/copy.lock"
  flock -n 8 || return 0
  # Empty while the primary can't be reached.
  source=$(sql "SELECT sender_host || ' ' || sender_port FROM pg_stat_wal_receiver WHERE status = 'streaming'")
  [[ -n "$source" ]] || { note_status "Its database isn't connected to the primary's, so it gets neither restore points nor current data. Check High Availability."; return 0; }
  PRIMARY_HOST=${source% *}; PRIMARY_PORT=${source##* }
  PGPASSWORD=$(env_value DB_PASSWORD)
  export PGPASSWORD

  listing=$(on_primary -v dir="$SHARED_DIR" 2>"$STATE_DIR/copy-error" <<'SQL'
WITH files AS (SELECT pg_ls_dir(:'dir') AS name)
SELECT json_build_object(
  'points', (SELECT COALESCE(json_agg(content::json), '[]') FROM
              (SELECT pg_read_file(:'dir' || '/' || name, 0, 100000, true) AS content FROM files WHERE name ~ '^\d{8}T\d{6}Z\.json$') p
              WHERE content IS NOT NULL),
  'deleted', (SELECT COALESCE(json_agg(left(name, 16)), '[]') FROM files WHERE name ~ '^\d{8}T\d{6}Z\.deleted$'));
SQL
  ) || { note_status "It couldn't read the primary's restore points. This is normal until both servers have been updated. $(grep . "$STATE_DIR/copy-error" | tail -1 | cut -c1-300)"; return 0; }
  note_status

  for id in $(jq -r '.deleted[]' <<< "$listing"); do
    [[ -e "$POINT_DIR/$id.deleted" ]] || { log "Deleting $id, as on the primary"; remove_point "$id"; }
  done
  # Halfway copies of something that is gone.
  for id in $(find "$POINT_DIR" -maxdepth 1 -name '*.dump.copying' -printf '%f\n' | cut -d. -f1); do
    on_list "$id" || rm -f "${POINT_DIR:?}/$id.dump.copying"
  done

  for id in $(jq -r '[.points[].id] | sort | reverse | .[]' <<< "$listing"); do
    valid_id "$id" || continue
    ! point_exists "$id" || continue
    point=$(jq -c --arg id "$id" '.points[] | select(.id == $id)' <<< "$listing")
    PROBLEM="The copy was interrupted. It continues by itself."
    # A file damaged on the primary never matches, so don't fetch it all day.
    if [[ "$(find "$mismatch" -mmin -360 -exec cat {} + 2>/dev/null)" == "$id" ]]; then
      problem="The copy didn't match the original. It is tried again within six hours."; failed="$id"
    elif fetch_point "$id" "$point"; then
      log "Copied $id from the primary"
    else
      problem="$PROBLEM"; failed="$id"
      [[ "$(cat "$mismatch" 2>/dev/null)" == "$id" ]] || break
    fi
  done

  # Automatic ones the primary doesn't have, such as from when this server was
  # the primary itself: only until there are enough newer ones.
  for id in $(points); do
    [[ "$(jq -r .reason "$POINT_DIR/$id.json")" != manual ]] || continue
    if on_list "$id"; then kept=$((kept + 1)); elif (( kept >= KEEP_AUTOMATIC )); then remove_point "$id"; fi
  done

  if [[ -n "$problem" ]]; then log "$problem"; report failed "$failed" 0 "$problem"; else report ok; fi
}

on_list() { jq -e --arg id "$1" 'any(.points[]; .id == $id)' <<< "$listing" >/dev/null; }

# Carries on where an interrupted copy stopped. Explicit returns, because
# `set -e` is off inside an `if`. Sets PROBLEM when it fails.
fetch_point() { # id json
  local id="$1" point="$2" size sha part have free reserve reported=-10
  size=$(jq -r .size <<< "$point"); sha=$(jq -r '.sha256 // ""' <<< "$point")
  [[ "$size" =~ ^[0-9]+$ ]] || return 1
  part="$POINT_DIR/$id.dump.copying"
  ( umask 077; touch "$part" ) || return 1
  have=$(stat -c %s "$part")
  (( have <= size )) || { : > "$part"; have=0; }

  # This server's own database grows too, so leave a tenth of the disk free.
  reserve=$(( $(df -Pk "$POINT_DIR" | awk 'NR==2 {print $2}') / 10 ))
  (( reserve > RESERVE_KB )) || reserve=$RESERVE_KB
  free=$(free_kb "$POINT_DIR")
  if (( free < (size - have) / 1024 + reserve )); then
    PROBLEM="Not enough disk space: $(mb "$free") free, and the copy needs $(mb $(( (size - have) / 1024 ))) on top of the $(mb "$reserve") that is kept free."
    return 1
  fi

  while (( have < size )); do
    if (( SECONDS - reported >= 5 )); then report copying "$id" "$have"; note_status; reported=$SECONDS; fi
    if ! on_primary -v file="$SHARED_DIR/$id.dump" -v from="$have" -v length="$CHUNK" \
        <<< "SELECT encode(pg_read_binary_file(:'file', :from, :length), 'base64')" | base64 -d >> "$part"; then
      truncate -s "$have" "$part"
      return 1
    fi
    (( $(stat -c %s "$part") > have )) || return 1
    have=$(stat -c %s "$part")
    sleep 1
  done

  # The same bytes as on the primary, which read the whole copy back when it
  # was made. The first ones have no checksum, so read those back here.
  if [[ -n "$sha" ]]; then
    [[ "$(sha256sum < "$part" | cut -d' ' -f1)" == "$sha" ]]
  else
    docker exec -i "$PG" pg_restore -f /dev/null < "$part"
  fi || { rm -f "$part"; echo "$id" > "$STATE_DIR/copy-mismatch"; PROBLEM="The copy didn't match the original. It is tried again within six hours."; return 1; }

  mv "$part" "$POINT_DIR/$id.dump" || return 1
  jq . <<< "$point" > "$POINT_DIR/$id.json.partial" || return 1
  chmod 644 "$POINT_DIR/$id.json.partial"
  mv "$POINT_DIR/$id.json.partial" "$POINT_DIR/$id.json"
  rm -f "$POINT_DIR/$id.deleted"
}

# =============================================================================
main() {
  [[ $EUID -eq 0 ]] || { echo "Please run as root." >&2; exit 1; }
  local command="${1:-}"; shift || true
  case "$command" in
    list)          cmd_list ;;
    create)        lock; cmd_create manual "${1:-}" ;;
    before-update) lock; cmd_create update ;;
    delete)        lock; cmd_delete "${1:-}" ;;
    restore)       lock; cmd_restore "${1:-}" ;;
    tick)          cmd_tick ;;
    run)           cmd_run ;;
    _switch)       cmd_switch ;;
    _follow)       cmd_follow "$@" ;;
    _copy)         cmd_copy ;;
    *) echo "Usage: restore-points.sh list | create [note] | restore <id> | delete <id>" >&2; exit 2 ;;
  esac
  exit
}
main "$@"
