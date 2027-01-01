#!/bin/bash
# Builds dist/ClassGuard.app and dist/ClassGuard.pkg. When both are signed, it
# also saves the package in the server's files, which is how it ships with
# ClassGuard. Commit those files with the release.
#
#   SIGN_APP        "Developer ID Application: ..."  (default: ad hoc)
#   SIGN_INSTALLER  "Developer ID Installer: ..."    (default: unsigned)
#   APP_PROFILE     the Developer ID provisioning profile for org.classguard.mac
#   FILTER_PROFILE  the one for org.classguard.mac.filter. Both are required for
#                   a signed build, because Apple only allows a network filter
#                   with them. WITHOUT_FILTER=1 leaves the filter out instead.
#   NOTARY_PROFILE  a login saved with `xcrun notarytool store-credentials`,
#                   to have Apple notarize the package (default: skipped)
#
# When two certificates share a name, use the SHA-1 hash that
# `security find-identity -v` shows instead of the name.
#
# Ad hoc builds are fine for trying the app by hand. The profile only
# matches a signed build.
set -euo pipefail
for name in APP_PROFILE FILTER_PROFILE; do
  [ -z "${!name:-}" ] || printf -v "$name" '%s/%s' "$(cd "$(dirname "${!name}")" && pwd)" "$(basename "${!name}")"
done
cd "$(dirname "$0")/.."
if [ -n "${SIGN_APP:-}" ] && [ -z "${WITHOUT_FILTER:-}" ]; then
  [ -f "${APP_PROFILE:-}" ] && [ -f "${FILTER_PROFILE:-}" ] ||
    { echo "Set APP_PROFILE and FILTER_PROFILE, or WITHOUT_FILTER=1."; exit 1; }
fi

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
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$stage/root/Library/LaunchAgents" "$stage/scripts" \
  "$stage/root/Library/LaunchDaemons" "$stage/root/Library/ClassGuard"
cp "$bin/ClassGuardMac" "$app/Contents/MacOS/"
cp packaging/Info.plist "$app/Contents/"
cp packaging/AppIcon.icns "$app/Contents/Resources/"
cp ../frontend/public/classguard-logo.png "$app/Contents/Resources/logo.png"
cp packaging/org.classguard.mac.agent.plist "$stage/root/Library/LaunchAgents/"
cp packaging/org.classguard.mac.updater.plist "$stage/root/Library/LaunchDaemons/"
chmod 644 "$stage"/root/Library/Launch*/*.plist
updater="$stage/root/Library/ClassGuard/ClassGuardUpdater"
cp "$bin/ClassGuardUpdater" "$updater"
install -m 755 packaging/postinstall "$stage/scripts/postinstall"

sign=(--force --options runtime --sign "${SIGN_APP:--}")
[ -n "${SIGN_APP:-}" ] && sign+=(--timestamp)
entitlements="$stage/app.entitlements"
cp packaging/ClassGuard.entitlements "$entitlements"
if [ -z "${WITHOUT_FILTER:-}" ]; then
  filter="$app/Contents/Library/SystemExtensions/org.classguard.mac.filter.systemextension"
  mkdir -p "$filter/Contents/MacOS"
  cp "$bin/ClassGuardFilter" "$filter/Contents/MacOS/"
  cp packaging/Filter-Info.plist "$filter/Contents/Info.plist"
  # macOS only replaces the filter when its version changes.
  for key in CFBundleShortVersionString CFBundleVersion; do
    plutil -replace "$key" -string "$(plutil -extract "$key" raw packaging/Info.plist)" "$filter/Contents/Info.plist"
  done
  if [ -n "${SIGN_APP:-}" ]; then
    # What the profiles allow. An app that claims this without them can't start.
    team=$(security cms -D -i "$APP_PROFILE" | plutil -extract TeamIdentifier.0 raw -)
    cp "$APP_PROFILE" "$app/Contents/embedded.provisionprofile"
    cp "$FILTER_PROFILE" "$filter/Contents/embedded.provisionprofile"
    # Files from a browser carry a quarantine mark.
    xattr -cr "$app"
    sed -i '' "s/TEAMID/$team/g" "$filter/Contents/Info.plist"
    sed "s/TEAMID/$team/g" packaging/Filter.entitlements > "$stage/filter.entitlements"
    /usr/libexec/PlistBuddy -c "Add :com.apple.application-identifier string $team.org.classguard.mac" \
      -c "Add :com.apple.developer.team-identifier string $team" \
      -c "Add :com.apple.developer.system-extension.install bool true" \
      -c "Add :com.apple.developer.networking.networkextension array" \
      -c "Add :com.apple.developer.networking.networkextension:0 string content-filter-provider-systemextension" \
      "$entitlements"
    codesign "${sign[@]}" --entitlements "$stage/filter.entitlements" "$filter"
  else
    codesign "${sign[@]}" "$filter"
  fi
fi
codesign "${sign[@]}" --entitlements "$entitlements" "$app"
codesign "${sign[@]}" --identifier org.classguard.mac.updater "$updater"
codesign --verify --strict --deep "$app"
codesign --verify --strict "$updater"
# Fails here, and not on a school's Mac, if the profiles don't fit.
"$app/Contents/MacOS/ClassGuardMac" --version >/dev/null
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

if [ -n "${NOTARY_PROFILE:-}" ]; then
  # Stapling fails if Apple refused the package, which stops the build here.
  xcrun notarytool submit dist/ClassGuard.pkg --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple dist/ClassGuard.pkg
fi

if [ -n "${SIGN_APP:-}" ] && [ -n "${SIGN_INSTALLER:-}" ]; then
  team=$(codesign -dv "$app" 2>&1 | sed -n 's/^TeamIdentifier=//p')
  server=../backend/src/data/mac-app
  cp dist/ClassGuard.pkg "$server/ClassGuard.pkg"
  printf '{ "version": "%s", "team_id": "%s", "sha256": "%s" }\n' \
    "$version" "$team" "$(shasum -a 256 dist/ClassGuard.pkg | cut -d ' ' -f 1)" > "$server/release.json"
  echo "Saved it in $server"
fi
