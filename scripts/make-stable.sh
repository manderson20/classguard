#!/usr/bin/env bash
# Prepares a released version from dev to become the stable one.
#
#   scripts/make-stable.sh 0.47.0
#
# It makes a local branch stable-0.47.0, ready for a pull request to main. That
# branch holds exactly the files of release v0.47.0, which a pull request from
# dev doesn't: dev may have moved on since that version was tested. There
# are never merge conflicts, because nothing is merged line by line.
# Merge the pull request with a merge commit, not squashed.
set -euo pipefail

fail() { echo "$*" >&2; exit 1; }
version="${1#v}"
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "Usage: scripts/make-stable.sh 1.2.3"
branch="stable-$version"

git fetch -q origin main dev "refs/tags/v$version:refs/tags/v$version" || fail "Couldn't get main, dev and v$version from GitHub."
commit=$(git rev-parse "v$version^{commit}")
git merge-base --is-ancestor "$commit" origin/dev || fail "v$version isn't on dev."

stable=$(git show origin/main:VERSION | tr -d '[:space:]')
[[ $stable != "$version" ]] || fail "$version is already the stable version."
[[ $(printf '%s\n' "$stable" "$version" | sort -V | tail -1) == "$version" ]] \
  || fail "Stable is already at $stable. Servers don't go back to a lower version."

# An urgent fix released straight to main must be in the new version too.
headings() { git show "$1:CHANGELOG.md" | grep -oE '^## \[[0-9]+\.[0-9]+\.[0-9]+\]' | sort; }
missing=$(comm -23 <(headings origin/main) <(headings "$commit"))
[[ -z $missing ]] || fail "These stable versions aren't in the changelog of $version, so their fixes would be lost:
$missing
Bring them to dev, release that, and make that version stable."

git branch "$branch" "$(git commit-tree "$commit^{tree}" -p origin/main -p "$commit" -m "Make $version the stable version")"
echo "Made the branch $branch. Next:"
echo "  git push -u origin $branch"
echo "and open a pull request from it to main."
