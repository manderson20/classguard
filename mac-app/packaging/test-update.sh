#!/bin/bash
# Tries the signed package and its updater for real, against a stand-in server.
# It installs ClassGuard and a test certificate, so it only runs in CI.
set -euo pipefail
[ "${CI:-}" = true ] || { echo "Only for CI: this changes the Mac it runs on."; exit 1; }
cd "$(dirname "$0")/.."

shipped=../backend/src/data/mac-app
version=$(plutil -extract CFBundleShortVersionString raw packaging/Info.plist)
if [ "$(plutil -extract version raw -o - "$shipped/release.json")" != "$version" ]; then
  echo "::warning::Version $version has not been signed yet, so the update test was skipped."
  exit 0
fi

app=/Applications/ClassGuard.app
updater=/Library/ClassGuard/ClassGuardUpdater
status=/Library/ClassGuard/update-status.json
installed() { plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist"; }
fail() { echo "FAILED: $1"; sudo cat "$status" /Library/ClassGuard/updater.log 2>/dev/null || true; exit 1; }
make_old() {
  sudo plutil -replace CFBundleShortVersionString -string 0.0.1 "$app/Contents/Info.plist"
  sudo rm -f "$status"
}

echo "== Notarized by Apple"
xcrun stapler validate "$shipped/ClassGuard.pkg" || fail "the package has no notarization ticket"
spctl --assess --verbose --type install "$shipped/ClassGuard.pkg" || fail "macOS would block the package"

echo "== Install"
sudo installer -pkg "$shipped/ClassGuard.pkg" -target /
[ "$(installed)" = "$version" ] || fail "wrong version installed"
[ "$("$app/Contents/MacOS/ClassGuardMac" --version)" = "$version" ] || fail "the app does not start"
sudo launchctl print system/org.classguard.mac.updater >/dev/null || fail "the updater is not loaded"
[ "$(stat -f '%Su %Sp' "$updater")" = "root -rwxr-xr-x" ] || fail "the updater's owner or permissions are wrong"
[ "$(stat -f '%Su %Sp' /Library/ClassGuard)" = "root drwxr-xr-x" ] || fail "the folder's owner or permissions are wrong"

# Added after 0.4.0. The check for 0.4.0 can go once a newer version is signed.
key=/Library/ClassGuard/device-key
if [ "$version" != 0.4.0 ]; then
  grep -Eqx '[0-9a-f]{64}' "$key" || fail "this Mac has no key of its own"
  [ "$(stat -f '%Su %Sp' "$key")" = "root -rw-r--r--" ] || fail "the key's owner or permissions are wrong"
  first_key=$(cat "$key")
fi

# It looks every minute, which would get in the way of the checks below.
sudo launchctl disable system/org.classguard.mac.updater
sudo launchctl bootout system/org.classguard.mac.updater

echo "== Stand-in server"
work=$(mktemp -d)
openssl req -x509 -newkey rsa:2048 -nodes -days 7 -subj /CN=localhost -addext subjectAltName=DNS:localhost \
  -addext extendedKeyUsage=serverAuth -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
# Trusted for the whole Mac, or else for root, which is who runs the updater.
trust() { sudo -H security add-trusted-cert "$@" -r trustRoot -p ssl -k /Library/Keychains/System.keychain "$work/cert.pem"; }
trust -d </dev/null || trust </dev/null || fail "the test certificate could not be trusted"
sudo -H security verify-cert -c "$work/cert.pem" -p ssl -s localhost || fail "the test certificate is not trusted"
site="$work/site/api/v1/mac-app"
mkdir -p "$site"
python3 - "$work" <<'PY' &
import functools, http.server, ssl, sys
work = sys.argv[1]
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=work + '/site')
server = http.server.ThreadingHTTPServer(('127.0.0.1', 8443), handler)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(work + '/cert.pem', work + '/key.pem')
server.socket = context.wrap_socket(server.socket, server_side=True)
server.serve_forever()
PY
trap 'kill %1' EXIT
offer() { echo "{\"version\":\"$1\"}" > "$site/update"; cp "$2" "$site/ClassGuard.pkg"; }
offer "$version" "$shipped/ClassGuard.pkg"
curl -fsS --retry 10 --retry-connrefused --cacert "$work/cert.pem" https://localhost:8443/api/v1/mac-app/update
sudo defaults write /Library/Preferences/org.classguard.mac ServerURL https://localhost:8443

echo "== Updates the released version"
git fetch -q --depth 1 origin main
git show FETCH_HEAD:backend/src/data/mac-app/ClassGuard.pkg > "$work/released.pkg"
git show FETCH_HEAD:backend/src/data/mac-app/release.json > "$work/released.json"
if [ "$(plutil -extract version raw -o - "$work/released.json")" != "$version" ]; then
  requirement() { codesign -d -r- "$app" 2>/dev/null; }
  new_requirement=$(requirement)
  sudo bash packaging/uninstall.sh
  sudo installer -pkg "$work/released.pkg" -target /
  sudo launchctl disable system/org.classguard.mac.updater
  sudo launchctl bootout system/org.classguard.mac.updater 2>/dev/null || true
  sudo defaults write /Library/Preferences/org.classguard.mac ServerURL https://localhost:8443
  # macOS keeps the permissions of an app as long as this stays the same.
  [ -n "$new_requirement" ] && [ "$(requirement)" = "$new_requirement" ] || fail "macOS would ask for the permissions again"
  sudo "$updater"
  [ "$(installed)" = "$version" ] || fail "the released version did not update itself"
  codesign --verify --strict "$app" || fail "the updated app is damaged"
  first_key=$(cat "$key")
fi

echo "== Updates an older version"
make_old
sudo "$updater"
[ "$(installed)" = "$version" ] || fail "the update was not installed"
codesign --verify --strict "$app" || fail "the updated app is damaged"
[ "$version" = 0.4.0 ] || [ "$(cat "$key")" = "$first_key" ] || fail "the update replaced this Mac's key"
[ ! -e /Library/ClassGuard/backup ] || fail "the backup was left behind"

echo "== Updates right away when asked to"
if [ "$version" != 0.4.0 ]; then
  sudo rm -f "$status"
  sudo "$updater" --if-due
  sudo plutil -replace CFBundleShortVersionString -string 0.0.1 "$app/Contents/Info.plist"
  sudo "$updater" --if-due
  [ "$(installed)" = 0.0.1 ] || fail "it looked for an update again within the hour"
  echo "{\"version\":\"$version\",\"request\":\"1\"}" > "$site/update"
  sudo "$updater" --if-due
  [ "$(installed)" = "$version" ] || fail "it did not update when asked to"
fi

echo "== Refuses an unsigned package"
offer "$version" dist/ClassGuard.pkg
make_old
sudo "$updater"
[ "$(installed)" = 0.0.1 ] || fail "an unsigned package was installed"
grep -q "signature could not be confirmed" "$status" || fail "the refusal was not reported"

echo "== Refuses a changed package"
python3 - "$shipped/ClassGuard.pkg" "$work/changed.pkg" <<'PY'
import sys
data = bytearray(open(sys.argv[1], 'rb').read())
data[len(data) // 2] ^= 0xFF
open(sys.argv[2], 'wb').write(data)
PY
offer "$version" "$work/changed.pkg"
make_old
sudo "$updater"
[ "$(installed)" = 0.0.1 ] || fail "a changed package was installed"

echo "== Refuses an old package offered as a new version"
offer 9.9.9 "$shipped/ClassGuard.pkg"
make_old
sudo "$updater"
[ "$(installed)" = 0.0.1 ] || fail "a mislabelled package was installed"

echo "== Puts the earlier version back after an interrupted update"
sudo installer -pkg "$shipped/ClassGuard.pkg" -target /
sudo mkdir /Library/ClassGuard/backup
sudo ditto "$app" /Library/ClassGuard/backup/ClassGuard.app
sudo touch /Library/ClassGuard/backup/complete
sudo rm "$app/Contents/MacOS/ClassGuardMac"
offer "$version" "$shipped/ClassGuard.pkg"
sudo "$updater"
[ "$("$app/Contents/MacOS/ClassGuardMac" --version)" = "$version" ] || fail "the backup was not put back"
codesign --verify --strict "$app" || fail "the restored app is damaged"

echo "== Uninstall"
sudo bash packaging/uninstall.sh
[ ! -e "$app" ] && [ ! -e /Library/ClassGuard ] || fail "files were left behind"
echo "All update checks passed."
