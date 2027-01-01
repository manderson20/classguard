#!/bin/bash
# Checks that the filter's version in Filter-Info.plist was raised when the
# filter changed. filter-version.txt holds the version and what it was made of.
#   bash packaging/filter-version.sh          checks it
#   bash packaging/filter-version.sh --save   remembers the filter as it is now
set -euo pipefail
cd "$(dirname "$0")/.."
saved=packaging/filter-version.txt
version=$(sed -n 's/.*<key>CFBundleVersion<\/key><string>\(.*\)<\/string>.*/\1/p' packaging/Filter-Info.plist)
# What the filter is made of. Other files in ClassGuardCore are only for the app.
files=$(ls Sources/ClassGuardFilter/*.swift Sources/CMembership/*.c Sources/CMembership/include/* \
  Sources/ClassGuardCore/{Config,Server,SiteAnswers,SiteName}.swift packaging/Filter.entitlements packaging/Filter-Info.plist | LC_ALL=C sort)
sum() { if command -v shasum >/dev/null; then shasum -a 256; else sha256sum; fi | cut -d ' ' -f 1; }
# Without the version itself.
now="$version $(for file in $files; do sed '/CFBundle\(Short\)*Version/d' "$file"; done | sum)"
if [ "${1:-}" = --save ]; then echo "$now" > "$saved"; echo "Saved filter version $version."; exit 0; fi
[ "$now" = "$(cat "$saved")" ] && exit 0
if [ "$version" = "$(cut -d ' ' -f 1 "$saved")" ]; then
  echo "The website filter's files changed, but its version is still $version."
  echo "If Macs need the change, raise both versions in packaging/Filter-Info.plist. If only the app uses it, leave them."
fi
echo "Then run: bash packaging/filter-version.sh --save"
exit 1
