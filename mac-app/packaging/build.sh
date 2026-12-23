#!/bin/bash
# Builds dist/ClassGuard.app and dist/ClassGuard.pkg. When both are signed, it
# also saves the package in the server's files, which is how it ships with
# ClassGuard. Commit those files with the release.
#
#   SIGN_APP        "Developer ID Application: ..."  (default: ad hoc)
#   SIGN_INSTALLER  "Developer ID Installer: ..."    (default: unsigned)
#
# Ad hoc builds are fine for trying the app by hand. The profile only
# matches a signed build.
set -euo pipefail
cd "$(dirname "$0")/.."

swift build -c release --arch arm64 --arch x86_64
bin=$(swift build -c release --arch arm64 --arch x86_64 --show-bin-path)

version=$(plutil -extract CFBundleShortVersionString raw packaging/Info.plist)

# Assembled outside this folder: file syncing (iCloud, in Documents) tags files,
# and codesign rejects the tags.
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

rm -rf dist
mkdir dist
app="$stage/root/Applications/ClassGuard.app"
mkdir -p "$app/Contents/MacOS" "$stage/root/Library/LaunchAgents" "$stage/scripts"
cp "$bin/ClassGuardMac" "$app/Contents/MacOS/"
cp packaging/Info.plist "$app/Contents/"
cp packaging/org.classguard.mac.agent.plist "$stage/root/Library/LaunchAgents/"
chmod 644 "$stage"/root/Library/LaunchAgents/*.plist
install -m 755 packaging/postinstall "$stage/scripts/postinstall"

if [ -n "${SIGN_APP:-}" ]; then
  codesign --force --options runtime --timestamp --sign "$SIGN_APP" "$app"
else
  codesign --force --options runtime --sign - "$app"
fi
codesign --verify --strict "$app"
cp -R "$app" dist/ClassGuard.app

# Without this, Installer may update a copy found elsewhere on the disk.
pkgbuild --analyze --root "$stage/root" "$stage/components.plist" >/dev/null
plutil -replace 0.BundleIsRelocatable -bool NO "$stage/components.plist"
args=(--root "$stage/root" --scripts "$stage/scripts" --component-plist "$stage/components.plist"
      --identifier org.classguard.mac.pkg --version "$version" --ownership recommended)
pkgbuild "${args[@]}" "$stage/component.pkg"

# MDM installs need a distribution package, which productbuild makes.
args=(--package "$stage/component.pkg")
[ -n "${SIGN_INSTALLER:-}" ] && args+=(--sign "$SIGN_INSTALLER" --timestamp)
productbuild "${args[@]}" dist/ClassGuard.pkg
echo "Built dist/ClassGuard.pkg, version $version"

if [ -n "${SIGN_APP:-}" ] && [ -n "${SIGN_INSTALLER:-}" ]; then
  team=$(codesign -dv "$app" 2>&1 | sed -n 's/^TeamIdentifier=//p')
  server=../backend/src/data/mac-app
  cp dist/ClassGuard.pkg "$server/ClassGuard.pkg"
  printf '{ "version": "%s", "team_id": "%s", "sha256": "%s" }\n' \
    "$version" "$team" "$(shasum -a 256 dist/ClassGuard.pkg | cut -d ' ' -f 1)" > "$server/release.json"
  echo "Saved it in $server"
fi
