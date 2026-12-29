#!/usr/bin/env bash
# Prints the GitHub release notes for the version in VERSION: its CHANGELOG.md
# section, then links to the docs as they were in that release.
# Fails if VERSION is malformed or the changelog has no section for it.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(tr -d '[:space:]' < VERSION)
if [[ ! $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  echo "VERSION must hold a version like 1.2.3, but holds '$version'" >&2
  exit 1
fi

# The "---" lines only separate sections in the changelog itself.
notes=$(awk -v heading="## [$version]" '
  index($0, heading) == 1 { found = 1; next }
  found && /^## /         { exit }
  found && $0 != "---"
' CHANGELOG.md)
if [[ -z ${notes//[[:space:]]/} ]]; then
  echo "CHANGELOG.md has no notes under '## [$version]'" >&2
  exit 1
fi

base="https://github.com/${GITHUB_REPOSITORY:-manderson20/classguard}/blob/v$version"
cat <<EOF
$notes

---

## Documentation for v$version

These links always show the documents as they were in this release.

| Document | Link |
|----------|------|
| Deployment Guide | [DEPLOYMENT.md]($base/DEPLOYMENT.md) |
| Security Policy | [SECURITY.md]($base/SECURITY.md) |
| Privacy Policy | [PRIVACY.md]($base/PRIVACY.md) |
| Disclaimer | [DISCLAIMER.md]($base/DISCLAIMER.md) |
| Full Changelog | [CHANGELOG.md]($base/CHANGELOG.md) |
EOF
