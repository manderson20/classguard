#!/bin/bash
# Gives this server the key that signs the Chrome extension, if it has none:
# writes what the API answers into .env. The API decides where it comes from, see
# backend/src/services/extensionKey.js.
#
# Runs at the end of install.sh and every minute from the update watcher. A key
# that is already in .env is never changed. The key goes to .env only: not into
# the output, a log, or a command that other accounts on this server can see.
set -uo pipefail

REPO_DIR="${CLASSGUARD_DIR:-/opt/classguard}"
API="${CLASSGUARD_API:-http://localhost:3001}"
STATE_DIR="${CLASSGUARD_STATE_DIR:-/var/lib/classguard}"
cd "$REPO_DIR" && [ -f .env ] || exit 0

# Not during an update or a restore. install.sh holds this lock itself.
if [ -z "${CLASSGUARD_LOCKED:-}" ]; then
  exec 8>"$STATE_DIR/lock" || exit 0
  flock -n 8 || exit 0
fi

has_key() { grep -qE "^EXTENSION_SIGNING_KEY=[\"']?[A-Za-z0-9+/]" .env; }

# The ID of an extension that was built here before. Then there was a key once,
# and the API doesn't make another.
BUILT=$(timeout 10 docker exec classguard-frontend cat /usr/share/nginx/html/downloads/extension-id.txt 2>/dev/null | tr -dc 'a-p' | head -c 32)
SECRET=$(sed -nE 's/^INTERNAL_SECRET=//p' .env | tail -1 | sed -E "s/^(['\"])(.*)\1\$/\2/")

QUERY="built=$BUILT"
has_key && QUERY="only_check=1"

for _ in $(seq 1 10); do
  ANSWER=$(curl -sf -m 20 -H @<(printf 'x-internal-secret: %s' "$SECRET") "$API/api/v1/ha/extension-key?$QUERY") || exit 0
  [ "$(jq -r '.soon' <<< "$ANSWER")" = "true" ] || break
  sleep 3
done
[ "$(jq -r '.ready' <<< "$ANSWER")" != "true" ] || exit 0

if ! has_key; then
  KEY=$(jq -r '.key // empty' <<< "$ANSWER")
  if [ -z "$KEY" ]; then
    echo "No extension key yet: $(jq -r '.waiting // "no answer"' <<< "$ANSWER")"
    exit 0
  fi
  [[ "$KEY" =~ ^[A-Za-z0-9+/=]{1000,6000}$ ]] || { echo "The answer isn't an extension key"; exit 1; }

  # Written in one step, so that .env is never half there.
  TMP=$(mktemp .env.key.XXXXXX) || exit 1
  trap 'rm -f "$TMP"' EXIT
  chmod --reference=.env "$TMP" && chown --reference=.env "$TMP" || exit 1
  { grep -v '^EXTENSION_SIGNING_KEY=' .env; printf 'EXTENSION_SIGNING_KEY=%s\n' "$KEY"; } > "$TMP" || exit 1
  mv "$TMP" .env || exit 1
  logger "ClassGuard extension-key: this server now has the key that signs the Chrome extension" 2>/dev/null || true
  echo "This server now has the key that signs the Chrome extension"
fi

# Both read .env only when they start. Also after a key was added by hand.
timeout 180 docker compose up -d --no-deps api extension-builder || exit 1
# What runs after this needs the API again.
for _ in $(seq 1 30); do
  curl -sf -m 5 "$API/health" >/dev/null && exit 0
  sleep 2
done
echo "The API didn't come back yet"
