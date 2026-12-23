#!/bin/bash
# Builds dist/ClassGuard.app and dist/ClassGuard-test.pkg.
#
#   SIGN_APP        "Developer ID Application: ..."  (default: ad hoc)
#   SIGN_INSTALLER  "Developer ID Installer: ..."    (default: unsigned)
#
# Ad hoc builds are fine for trying the app by hand. The Mosyle profile
# matches on the Developer ID team, so the real test needs both identities.
set -euo pipefail
cd "$(dirname "$0")/.."

swift build -c release --arch arm64 --arch x86_64
bin=$(swift build -c release --arch arm64 --arch x86_64 --show-bin-path)

rm -rf dist
app=dist/root/Applications/ClassGuard.app
mkdir -p "$app/Contents/MacOS" dist/root/Library/LaunchAgents dist/scripts
cp "$bin/ClassGuardMac" "$app/Contents/MacOS/"
cp packaging/Info.plist "$app/Contents/"
cp packaging/org.classguard.mac.agent.plist dist/root/Library/LaunchAgents/
chmod 644 dist/root/Library/LaunchAgents/*.plist
install -m 755 packaging/postinstall dist/scripts/postinstall

if [ -n "${SIGN_APP:-}" ]; then
  codesign --force --options runtime --timestamp --sign "$SIGN_APP" "$app"
else
  codesign --force --options runtime --sign - "$app"
fi
codesign --verify --strict "$app"
cp -R "$app" dist/ClassGuard.app

# Without this, Installer may update a copy found elsewhere on the disk.
pkgbuild --analyze --root dist/root dist/components.plist >/dev/null
plutil -replace 0.BundleIsRelocatable -bool NO dist/components.plist
args=(--root dist/root --scripts dist/scripts --component-plist dist/components.plist
      --identifier org.classguard.mac.pkg --version 0.1.0 --ownership recommended)
[ -n "${SIGN_INSTALLER:-}" ] && args+=(--sign "$SIGN_INSTALLER")
pkgbuild "${args[@]}" dist/ClassGuard-test.pkg
echo "Built dist/ClassGuard-test.pkg"
