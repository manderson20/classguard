#!/usr/bin/env bash
# Installs the stable version of ClassGuard on this machine with its own
# install.sh, fills it with sample data, updates it to the code in this folder
# the way a real server does, and checks that everything still works: data,
# sign-in, DNS, the Chrome extension download, and every page of the website in
# a browser, as an admin and as a teacher.
#
#   npm ci && sudo bash tests/server/run.sh [version to start from]
#
# Only for a throwaway machine with Docker, such as GitHub's: it installs
# ClassGuard, a firewall and a systemd timer, and doesn't take them away again.
# It tests what is committed. Without an argument it starts from origin/main,
# which is what servers on the Stable channel run.
set -Eeuo pipefail
trap 'echo "::error::Stopped at line $LINENO: $BASH_COMMAND"' ERR

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$(dirname "$HERE")")"
FROM="${1:-origin/main}"
W=/opt/classguard-server-test
SERVER="$W/classguard"
LOG="$W/logs"

[[ $EUID -eq 0 ]] || { echo "Run as root."; exit 1; }
if [[ -e "$W" || -e /var/lib/classguard/installed-commit || -n "$(docker ps -aq --filter name='^classguard-')" ]]; then
  echo "ClassGuard is already on this machine. This test would change it, so it stops here."
  exit 1
fi

step() { echo; echo "=== $*"; }
# The checkout may belong to another user than root.
git_here() { git -c safe.directory='*' -C "$ROOT" "$@"; }
release() { git_here push -q --force "$W/github.git" "$1:refs/heads/main"; }
install() {
  ( cd "$SERVER" && bash install.sh ) > "$LOG/$1.txt" 2>&1 || { tail -60 "$LOG/$1.txt"; echo "install.sh failed"; return 1; }
}

OLD=$(git_here rev-parse "$FROM^{commit}")
NEW=$(git_here rev-parse HEAD)
OLD_VERSION=$(git_here show "$OLD:VERSION")
NEW_VERSION=$(git_here show "$NEW:VERSION")
EXTENSION_VERSION=$(git_here show "$NEW:chrome-extension/package.json" | jq -r .version)

# A stand-in for GitHub, so that the server finds the new version where it looks.
mkdir -p "$LOG"
git init -q --bare -b main "$W/github.git"
git config --system --add safe.directory "$W/github.git"
release "$OLD"

step "Install $OLD_VERSION"
git clone -q "$W/github.git" "$SERVER"
# Some of GitHub's machines have a proxy of their own on 127.0.0.2:443, and then
# nothing can use port 443 on every address. So the website only gets the
# address install.sh finds too.
ADDRESS=$(ip route get 1.1.1.1 2>/dev/null | sed -nE 's/.* src ([0-9.]+).*/\1/p' || true)
cat > "$W/ports.yml" <<YML
services:
  frontend:
    ports: !override [ "${ADDRESS:-127.0.0.1}:80:80", "${ADDRESS:-127.0.0.1}:443:443" ]
YML
export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}:$W/ports.yml"
install install
set -a
BASE=$(sed -n 's/^APP_URL=//p' "$SERVER/.env")
DNS_IP=$(sed -n 's/^DNS_BIND_IP=//p' "$SERVER/.env")
set +a

# Stands in for the DNS servers on the internet, so that this doesn't depend on
# any real website.
NETWORK=$(docker inspect classguard-api --format '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}}{{end}}')
docker run -d --name server-test-dns --network "$NETWORK" -v "$HERE/internet-dns.js:/dns.js:ro" \
  "$(sed -n 's/^FROM //p' "$ROOT/dns-engine/Dockerfile" | head -1)" node /dns.js >/dev/null
UPSTREAM=$(docker inspect server-test-dns --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}')

step "Add sample data"
# Versions before 0.68.6 don't make the extension's key themselves.
grep -q '^EXTENSION_SIGNING_KEY=.' "$SERVER/.env" ||
  ( cd "$SERVER" && docker compose run --rm extension-builder node scripts/generate-key.js 2>/dev/null ) | grep '^EXTENSION_SIGNING_KEY=' >> "$SERVER/.env"
EXAMPLES=$(node "$HERE/seed.js" "$UPSTREAM")
export EXAMPLES
( cd "$SERVER" && docker compose up -d extension-builder ) >/dev/null 2>&1
# It reads its settings once a minute, and may have missed the API at its start.
docker restart classguard-extension-builder >/dev/null
docker exec classguard-redis redis-cli del classguard:dns-engine-settings >/dev/null

step "Check $OLD_VERSION before the update"
BEFORE=$(node "$HERE/check.js" before "$OLD_VERSION")
export BEFORE

step "Update to $NEW_VERSION"
release "$NEW"
install update
[[ "$(git -C "$SERVER" rev-parse HEAD)" == "$NEW" ]] || { echo "The server didn't get the new version"; grep -E "INFO|WARN|ERROR" "$LOG/update.txt"; exit 1; }
grep -E "^  (apply|new permissions)|\[restore-points\] Saved" "$LOG/update.txt" || true

# Both are run, so that one failure doesn't hide another.
failed=0
step "Check $NEW_VERSION after the update"
node "$HERE/check.js" after "$NEW_VERSION" "$EXTENSION_VERSION" || failed=1
step "Open every page as an admin and as a teacher"
node "$HERE/pages.js" || failed=1
step "Open every page at the sizes of an iPhone and an iPad, in Safari's engine"
# Playwright's own image has that engine with everything it needs.
PLAYWRIGHT="mcr.microsoft.com/playwright:v$(node -p "require('$HERE/package.json').dependencies['playwright-core']")"
docker pull -q "$PLAYWRIGHT" &&
  docker run --rm --init --ipc=host --network host -e BASE -e DNS_IP -e EXAMPLES -v "$ROOT:/code:ro" \
    "$PLAYWRIGHT" node /code/tests/server/phones.js || failed=1
exit "$failed"
