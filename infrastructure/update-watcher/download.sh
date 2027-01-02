#!/usr/bin/env bash
# Puts the newest code of this server's update channel in the ClassGuard folder.
# install.sh runs it first; it changes files only, never containers or the
# database.
#
# A channel is a branch on GitHub: Stable is main, Development is dev. Super
# admins choose it under System Updates. It's in the settings table, which every
# server in a cluster shares, because they all have to run the same version.
# Without a choice, or when the database can't be read, the branch this folder
# already follows is used.
#
# It never installs a lower version: database changes don't run backwards. A
# server that moves to a channel with an older version waits for it to catch up.
set -euo pipefail

main() {
  GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; NC='\033[0m'
  info()  { echo -e "${GREEN}[INFO]${NC}  $*"; }
  warn()  { echo -e "${YELLOW}[WARN]${NC}  $*"; }
  error() { echo -e "${RED}[ERROR]${NC} $*"; exit 1; }

  # The repository was called classguard before it got the name classhawk. GitHub
  # forwards the old address, but a server shouldn't depend on that.
  other_name() {
    local url new
    url=$(git remote get-url origin)
    case "$url" in
      */classguard|*/classguard.git) new="${url%/classguard*}/classhawk${url##*/classguard}" ;;
      */classhawk|*/classhawk.git)   new="${url%/classhawk*}/classguard${url##*/classhawk}" ;;
      *) return 1 ;;
    esac
    GIT_TERMINAL_PROMPT=0 git fetch -q "$new" "+refs/heads/$branch:refs/remotes/$target" 2>/dev/null || return 1
    git remote set-url origin "$new"
    info "The code has a new address on GitHub. This server uses it from now on."
  }

  local pg_hba=infrastructure/postgres/pg_hba.conf   # tracked, but the API adds standby servers to it
  local installed_file="${CLASSGUARD_STATE_DIR:-/var/lib/classguard}/installed-commit"
  local upstream branch channel target head_version new_version hba

  if [[ -n "$(git status --porcelain | grep -v " $pg_hba\$" || true)" ]]; then
    warn "Uncommitted local changes in $PWD — not downloading anything. Commit/stash them and re-run to update."
    return 0
  fi

  # The upstream ref, not the local branch name, which can be 'master' on a
  # folder made with git init.
  upstream=$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null || echo origin/main)
  branch="${upstream#origin/}"
  channel=$(timeout 30 docker exec classguard-postgres psql -U classguard classguard -tAc \
    "SELECT value FROM settings WHERE key = 'update_channel'" 2>/dev/null </dev/null | tr -d '[:space:]' || true)
  case "$branch" in
    main|dev)
      # The names are in backend/src/services/updateChannel.js too.
      case "$channel" in
        stable)      branch=main ;;
        development) branch=dev ;;
      esac ;;
    *) warn "This folder follows the branch $branch, set by hand, so the choice under System Updates isn't used." ;;
  esac
  target="origin/$branch"

  # A folder cloned with only one branch doesn't know the other one yet.
  git config --get-all remote.origin.fetch | grep -E "refs/heads/(\*|$branch):" >/dev/null \
    || git remote set-branches --add origin "$branch"
  git fetch -q origin "+refs/heads/$branch:refs/remotes/$target" || other_name \
    || error "Couldn't download the $branch branch from GitHub. Nothing was changed."

  head_version=$(tr -d '[:space:]' < VERSION)
  new_version=$(git show "$target:VERSION" | tr -d '[:space:]')
  [[ -n "$new_version" ]] || error "The $branch branch has no version number. Nothing was changed."

  # To sort -V, "~" comes before nothing, so 0.54.0-dev.3 is lower than 0.54.0.
  if [[ "$new_version" != "$head_version" && "$(printf '%s\n' "${new_version/-/\~}" "${head_version/-/\~}" | sort -V | tail -1)" == "${head_version/-/\~}" ]]; then
    # The downloaded code can be newer than what runs, after an update that failed.
    # It may have changed the database already, so don't carry on with either.
    if [[ -s "$installed_file" && "$(cat "$installed_file")" != "$(git rev-parse HEAD)" ]]; then
      error "An update to $head_version was started but didn't finish, and $branch has the older $new_version. Choose the previous channel again and update, or go back to a restore point."
    fi
    git branch -q --set-upstream-to="$target"
    info "$branch has version $new_version, which is older than $head_version. Keeping $head_version until $branch has a newer one."
    return 0
  fi

  # Nothing new, possibly with commits made on this server on top.
  if [[ "$upstream" == "$target" ]] && git merge-base --is-ancestor "$target" HEAD; then
    info "Already up to date with $branch ($head_version)"
    return 0
  fi

  # Also right when the history on GitHub was rewritten. There's no local work to
  # lose, as checked above. Git leaves a changed pg_hba.conf alone unless the new
  # version changes that file too; then the one from this server stays.
  if ! git checkout -q --track -B "$branch" "$target" 2>/dev/null; then
    hba=$(cat "$pg_hba")
    git checkout -q --force --track -B "$branch" "$target" || error "Couldn't switch to the downloaded version."
    printf '%s\n' "$hba" > "$pg_hba"
  fi
  info "Downloaded $new_version from $branch (was $head_version)"
}
# Read completely before it runs, because the download replaces this file.
main "$@"; exit
