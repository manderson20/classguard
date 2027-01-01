#!/bin/bash
# Puts the keys of a restored backup into .env and restarts the API. Runs every
# minute from the update watcher and does nothing unless a backup was just restored
# (backend/src/services/restoredKeys.js). If the API doesn't start with them, the old
# .env comes back. The keys go to .env only: not into the output, a log, or a command
# that other accounts on this server can see.
set -uo pipefail

REPO_DIR="${CLASSGUARD_DIR:-/opt/classguard}"
API="${CLASSGUARD_API:-http://localhost:3001}"
STATE_DIR="${CLASSGUARD_STATE_DIR:-/var/lib/classguard}"
ENV_OLD=.env.before-restore
cd "$REPO_DIR" && [ -f .env ] || exit 0

env_value() { sed -nE "s/^$1=//p" .env | tail -1 | sed -E "s/^(['\"])(.*)\1\$/\2/"; }
call() { curl -sf -m 10 -H @<(printf 'x-internal-secret: %s' "$(env_value INTERNAL_SECRET)") -H 'Content-Type: application/json' "$API/api/v1/backup/$1" "${@:2}"; }
say() { logger "ClassGuard restored-keys: $1" 2>/dev/null || true; echo "$1"; }
restart_api() {
  timeout 180 docker compose up -d --no-deps --force-recreate api >/dev/null 2>&1 || return 1
  for _ in $(seq 1 40); do
    curl -sf -m 5 "$API/health" >/dev/null && return 0
    sleep "${CLASSGUARD_PAUSE:-3}"
  done
  return 1
}

# Not during an update, a restore point or joining a cluster.
mkdir -p "$STATE_DIR"
exec 8>"$STATE_DIR/lock" || exit 0
flock -n 8 || exit 0

PLAN=$(call restored-keys) || exit 0
[ "$(jq -r '.keys != null' <<< "$PLAN")" = "true" ] || { rm -f "$ENV_OLD"; exit 0; }
mapfile -t NAMES < <(jq -r '.keys | keys[]' <<< "$PLAN")

umask 077
rm -f .env.restored.*
# After an interruption the first copy is the real one.
if [ ! -f "$ENV_OLD" ]; then cp -p .env .env.restored.old && mv .env.restored.old "$ENV_OLD" || exit 1; fi

# Written in one step, so that .env is never half there.
TMP=$(mktemp .env.restored.XXXXXX) || exit 1
trap 'rm -f "$TMP"' EXIT
chmod --reference=.env "$TMP" && chown --reference=.env "$TMP" && cat .env > "$TMP" || exit 1
for NAME in "${NAMES[@]}"; do
  VALUE=$(jq -r --arg name "$NAME" '.keys[$name]' <<< "$PLAN")
  # The API checked both already.
  [[ "$NAME" =~ ^[A-Z_]+$ && "$VALUE" =~ ^[A-Za-z0-9_.+/=-]+$ ]] || { say "A key has a form that .env can't hold"; exit 1; }
  sed -i "/^$NAME=/d" "$TMP" && printf '%s=%s\n' "$NAME" "$VALUE" >> "$TMP" || exit 1
done
mv "$TMP" .env || exit 1

if restart_api; then
  grep -q '^EXTENSION_SIGNING_KEY=.' .env && timeout 180 docker compose up -d --no-deps extension-builder >/dev/null 2>&1
  call restored-keys -d '{"done":true}' >/dev/null && rm -f "$ENV_OLD"
  say "The keys of the restored backup are in place"
else
  cp -p "$ENV_OLD" .env.restored.old && mv .env.restored.old .env
  restart_api
  call restored-keys -d "{\"error\":\"ClassGuard didn't start with the keys from the backup, so this server uses its own again.\"}" >/dev/null && rm -f "$ENV_OLD"
  say "The API didn't start with the keys of the restored backup, so the old ones are back"
  exit 1
fi
