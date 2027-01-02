#!/usr/bin/env bash
# Runs download.sh and scripts/make-stable.sh in throwaway git repositories, with
# a stand-in for the database. Needs only git.
#   bash infrastructure/update-watcher/test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
export GIT_AUTHOR_NAME=Test GIT_AUTHOR_EMAIL=test@example.org GIT_COMMITTER_NAME=Test GIT_COMMITTER_EMAIL=test@example.org
export GIT_CONFIG_GLOBAL=/dev/null CLASSGUARD_STATE_DIR="$W/state" PATH="$W/bin:$PATH"
mkdir -p "$W/bin" "$W/state"
printf '#!/bin/sh\n[ -f "%s/channel" ] || exit 1\ncat "%s/channel"\n' "$W" "$W" > "$W/bin/docker"; chmod +x "$W/bin/docker"

equal()   { [[ "$2" == "$3" ]] && echo "ok - $1" || { echo "NOT OK - $1: expected '$3', got '$2'" >&2; cat "$W/log" >&2; exit 1; }; }
channel() { echo "$1" > "$W/channel"; }
server()  { ( cd "$W/server" && "$@" ); }
state()   { server sh -c 'echo "$(cat VERSION) $(git rev-parse --abbrev-ref "@{u}")"'; }
download() { server bash infrastructure/update-watcher/download.sh > "$W/log" 2>&1 && echo ok || echo failed; }
installed() { server git rev-parse HEAD > "$W/state/installed-commit"; }
version() { # branch version: release it on GitHub
  ( cd "$W/dev"; git checkout -q "$1"; echo "$2" > VERSION
    printf '# Changelog\n\n## [%s]\n%s' "$2" "$(tail -n +2 CHANGELOG.md 2>/dev/null || true)" > CHANGELOG.md
    git add -A; git commit -qm "$2"; git tag "v$2"; git push -q origin "$1" "v$2" )
}
stable() { # version: make it stable, as on GitHub
  ( cd "$W/dev"; git checkout -q main; git reset -q --hard origin/main; bash "$ROOT/scripts/make-stable.sh" "$1" \
    && git merge -q --no-ff -m "Merge $1" "stable-$1" && git push -q origin main ) > "$W/log" 2>&1 && echo ok || echo failed
}

git init -q --bare -b main "$W/github.git"
git clone -q "$W/github.git" "$W/dev" 2>/dev/null
mkdir -p "$W/dev/infrastructure/"{update-watcher,postgres}
cp "$ROOT/infrastructure/update-watcher/download.sh" "$W/dev/infrastructure/update-watcher/"
echo base > "$W/dev/infrastructure/postgres/pg_hba.conf"
( cd "$W/dev"; git symbolic-ref HEAD refs/heads/main; git commit -q --allow-empty -m start )
version main 1.9.0
( cd "$W/dev"; git push -q origin main:dev; git fetch -q; git checkout -q --track origin/dev )
git clone -q --single-branch "$W/github.git" "$W/server"; installed

version dev 1.10.0
equal "without a choice, the cloned branch is followed" "$(download) $(state)" "ok 1.9.0 origin/main"
channel stable
equal "stable doesn't get development versions" "$(download) $(state)" "ok 1.9.0 origin/main"
echo standby >> "$W/server/infrastructure/postgres/pg_hba.conf"
channel development
equal "development gets them, also with a standby registered" "$(download) $(state)" "ok 1.10.0 origin/dev"; installed
equal "and the standby stays registered" "$(tail -1 "$W/server/infrastructure/postgres/pg_hba.conf")" standby
equal "nothing new" "$(download) $(grep -c 'Already up to date' "$W/log")" "ok 1"
rm "$W/channel"
equal "the channel stays when the database is down" "$(download) $(state)" "ok 1.10.0 origin/dev"

version dev 1.11.0
channel stable
equal "moving to an older stable keeps the version" "$(download) $(state)" "ok 1.10.0 origin/main"
equal "and again" "$(download) $(state)" "ok 1.10.0 origin/main"
equal "1.10.0 becomes stable while dev is at 1.11.0" "$(stable 1.10.0) $(git -C "$W/github.git" show main:VERSION)" "ok 1.10.0"
equal "with exactly its files" "$(git -C "$W/github.git" diff --stat v1.10.0 main)" ""
equal "the server moves to the stable copy of its version" "$(download) $(state) $(git -C "$W/server" rev-parse HEAD)" "ok 1.10.0 origin/main $(git -C "$W/github.git" rev-parse main)"; installed
equal "a lower version can't become stable" "$(stable 1.9.0)" failed

version main 1.10.1
equal "an urgent fix reaches stable" "$(download) $(state)" "ok 1.10.1 origin/main"; installed
equal "a version without that fix can't become stable" "$(stable 1.11.0) $(grep -c '1.10.1' "$W/log")" "failed 1"
( cd "$W/dev"; git checkout -q dev; git merge -q -X ours origin/main -m "Merge main" ) >/dev/null
printf '\n## [1.10.1]\n' >> "$W/dev/CHANGELOG.md"
( cd "$W/dev"; echo new > infrastructure/postgres/pg_hba.conf )
version dev 1.12.0
equal "a version with it can" "$(stable 1.12.0)" ok
equal "the server's own list wins when that file changed" "$(download) $(state) $(tail -1 "$W/server/infrastructure/postgres/pg_hba.conf")" "ok 1.12.0 origin/main standby"; installed

version dev 1.13.0
channel development; download >/dev/null     # and then the update fails before it's installed
channel stable
equal "a half-finished update isn't carried on with another channel" "$(download) $(grep -c "didn't finish" "$W/log")" "failed 1"
channel development; download >/dev/null; installed

version dev 1.14.0-dev.9; download >/dev/null; version dev 1.14.0-dev.10
equal "development versions count up" "$(download) $(state)" "ok 1.14.0-dev.10 origin/dev"
version dev 1.14.0
equal "and the final version replaces them" "$(download) $(state)" "ok 1.14.0 origin/dev"; installed
version dev 1.14.0-dev.11
equal "but not the other way round" "$(download) $(state)" "ok 1.14.0 origin/dev"
version dev 1.15.0; download >/dev/null; installed

( cd "$W/dev"; git checkout -q dev; git commit -q --amend -m rewritten; git push -qf origin dev )
equal "rewritten history is followed" "$(download) $(git -C "$W/server" rev-parse HEAD)" "ok $(git -C "$W/github.git" rev-parse dev)"
echo changed > "$W/server/VERSION"
equal "files changed by hand stop it" "$(download) $(cat "$W/server/VERSION")" "ok changed"
server git checkout -q VERSION
mv "$W/github.git" "$W/classhawk.git"
server git remote set-url origin "$W/classguard.git"
( cd "$W/dev"; git remote set-url origin "$W/classhawk.git" ); version dev 1.15.1
equal "a renamed repository is found" "$(download) $(state) $(server git remote get-url origin)" "ok 1.15.1 origin/dev $W/classhawk.git"; installed
mv "$W/classhawk.git" "$W/classguard.git"
( cd "$W/dev"; git remote set-url origin "$W/classguard.git" ); version dev 1.15.2
equal "and also when it goes back to the old name" "$(download) $(state) $(server git remote get-url origin)" "ok 1.15.2 origin/dev $W/classguard.git"; installed
mv "$W/classguard.git" "$W/github.git"
server git remote set-url origin "$W/github.git"; ( cd "$W/dev"; git remote set-url origin "$W/github.git" )
server git checkout -q -b mine; ( cd "$W/dev"; git push -q origin dev:mine ); server sh -c 'git remote set-branches --add origin mine; git fetch -q; git branch -q -u origin/mine'
equal "a branch set by hand is kept" "$(download) $(state)" "ok 1.15.2 origin/mine"
git -C "$W/github.git" branch -q -D mine
equal "a branch that's gone is an error" "$(download) $(grep -c 'ERROR.*Nothing was changed' "$W/log")" "failed 1"
echo "All passed."
