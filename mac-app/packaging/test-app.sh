#!/bin/bash
# Installs the app that was just built and tries it for real on this Mac, with
# a stand-in for the ClassGuard server: the setup screen, a teacher's lock, app
# blocks and the live screen. It covers the screen and quits apps, so it only
# runs in CI.
set -euo pipefail
[ "${CI:-}" = true ] || { echo "Only for CI: this changes the Mac it runs on."; exit 1; }
cd "$(dirname "$0")/.."

shots="$PWD/dist"
work=$(mktemp -d)
label=org.classguard.mac.agent
app=/Applications/ClassGuard.app/Contents/MacOS/ClassGuardMac
prefs=/Library/Preferences/org.classguard.mac
game=com.apple.calculator
own_copy=

fail() {
  echo "FAILED: $1"
  screencapture -x "$shots/failed.png" || true
  echo "-- windows"; "$work/windows" all || true
  echo "-- requests"; tail -20 "$work/log" || true
  echo "-- app"; launchctl print "gui/$(id -u)/$label" | grep -E "state|pid|last exit" || true
  log show --last 1m --style compact --predicate 'process == "ClassGuardMac" AND messageType >= 16' | tail -15 || true
  exit 1
}
# until_ok SECONDS MESSAGE COMMAND...
until_ok() {
  local seconds=$1 message=$2 started=$SECONDS
  shift 2
  until "$@"; do
    [ $((SECONDS - started)) -lt "$seconds" ] || fail "$message"
    sleep 0.3
  done
  echo "ok after $((SECONDS - started)) s: $message"
}
not() { ! "$@"; }
running() { pgrep -x "$1" >/dev/null; }
covered() { [ "$("$work/windows" covering)" = yes ]; }
in_front() { [ "$("$work/windows" front)" = "$1" ]; }
received() { [ -s "$work/$1" ]; }
# What the server says from now on: check-in settings, then the live answer.
settings() { echo "$1" > "$work/settings.json"; }
live() { echo "$1" > "$work/live.new" && mv "$work/live.new" "$work/live.json"; }
quiet='"lock":null,"blocked_apps":[],"chrome_only":false,"send_screen":null,"send_apps":false'
permission_off='{"gate_enabled":true,"gate_administrators":true,"organization_name":"Example School","unlock_code_hash":null}'
setup_off='{"gate_enabled":false,"gate_administrators":true,"organization_name":"Example School","unlock_code_hash":null}'

cat > "$work/windows.swift" <<'SWIFT'
import AppKit
// "covering": does ClassGuard cover every display above all other apps?
// "front": the bundle ID of the app that gets the keyboard. "all": a list.
let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
func bounds(_ w: [String: Any]) -> CGRect { CGRect(dictionaryRepresentation: w[kCGWindowBounds as String] as! CFDictionary) ?? .zero }
switch CommandLine.arguments.last {
case "covering":
    var count: UInt32 = 0
    CGGetActiveDisplayList(0, nil, &count)
    var displays = [CGDirectDisplayID](repeating: 0, count: Int(count))
    CGGetActiveDisplayList(count, &displays, &count)
    let covers = windows.filter { ($0[kCGWindowOwnerName as String] as? String)?.hasPrefix("ClassGuard") == true
        && ($0[kCGWindowLayer as String] as? Int ?? 0) >= NSWindow.Level.screenSaver.rawValue }.map(bounds)
    print(!displays.isEmpty && displays.allSatisfy { covers.contains(CGDisplayBounds($0)) } ? "yes" : "no")
case "front": print(NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "")
default:
    for w in windows { print(w[kCGWindowLayer as String] ?? "", w[kCGWindowOwnerName as String] ?? "", bounds(w)) }
}
SWIFT
swiftc -o "$work/windows" "$work/windows.swift"

echo "== Stand-in server"
openssl req -x509 -newkey rsa:2048 -nodes -days 7 -subj /CN=localhost -addext subjectAltName=DNS:localhost \
  -addext extendedKeyUsage=serverAuth -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
# The app runs as the user, so the certificate has to be trusted for everyone.
# macOS normally wants a person to approve that.
sudo security authorizationdb write com.apple.trust-settings.admin allow
sudo -H security add-trusted-cert -d -r trustRoot -p ssl -k /Library/Keychains/System.keychain "$work/cert.pem" </dev/null ||
  fail "the test certificate could not be trusted"
security verify-cert -c "$work/cert.pem" -p ssl -s localhost || fail "the test certificate is not trusted"
settings "$setup_off"
live "{\"rev\":\"0\",$quiet}"
cat > "$work/server.py" <<'PY'
import http.server, json, os, ssl, sys, time
work = sys.argv[1]
read = lambda name: json.load(open(f'{work}/{name}'))
class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def do_GET(self): self.answer({'version': None})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        what = self.path.rsplit('/', 1)[-1]
        key = self.headers.get('X-ClassGuard-Device-Key') or ''
        with open(f'{work}/log', 'a') as log: print(what, len(key), str(body)[:300], file=log)
        if what == 'check-in':
            json.dump(body, open(f'{work}/check-in.json', 'w'))
            return self.answer(read('settings.json'))
        if what == 'reply':
            for name in ('apps', 'screen'):
                if body.get(name): json.dump(body[name], open(f'{work}/{name}.json', 'w'))
            return self.answer({'ok': True})
        until = time.time() + 25
        while read('live.json')['rev'] == body.get('rev') and time.time() < until: time.sleep(0.1)
        self.answer(read('live.json'))
    def answer(self, value):
        data = json.dumps(value).encode()
        self.send_response(200)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        try: self.wfile.write(data)
        except OSError: pass
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 8444), Handler)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(work + '/cert.pem', work + '/key.pem')
server.socket = context.wrap_socket(server.socket, server_side=True)
server.serve_forever()
PY
python3 "$work/server.py" "$work" &
server=$!
finish() {
  kill "$server" $own_copy 2>/dev/null || true
  sudo bash packaging/uninstall.sh || true
}
trap finish EXIT
sleep 1
curl -fsS --retry 10 --retry-connrefused --cacert "$work/cert.pem" https://localhost:8444/api/v1/mac-app/update
sudo defaults write "$prefs" ServerURL https://localhost:8444
sudo defaults write "$prefs" EnrollmentKey test-key
sudo chmod 644 "$prefs.plist"

echo "== Install"
sudo installer -allowUntrusted -pkg dist/ClassGuard.pkg -target /
grep -Eqx '[0-9a-f]{64}' /Library/ClassGuard/device-key || fail "this Mac has no key of its own"
until_ok 30 "the Mac checks in by itself" received check-in.json
python3 - "$work/check-in.json" <<'PY'
import json, sys
body = json.load(open(sys.argv[1]))
print({k: v for k, v in body.items() if k != 'serial_number'})
assert body['uptime_seconds'] > 0
PY
grep -q '^check-in 64 ' "$work/log" || fail "the Mac did not send its own key"
until_ok 30 "the Mac asks what a teacher turned on" grep -q '^live 64 ' "$work/log"
covered && fail "the screen is covered before anyone asked for it"

echo "== A teacher locks this Mac"
open -a TextEdit
live "{\"rev\":\"lock\",\"lock\":{\"message\":\"Eyes up, please\",\"seconds\":600},\"blocked_apps\":[],\"chrome_only\":false,\"send_screen\":null,\"send_apps\":false}"
until_ok 10 "the lock covers every display" covered
until_ok 5 "ClassGuard gets the keyboard" in_front org.classguard.mac
screencapture -x "$shots/locked.png"
open -a TextEdit
sleep 1
until_ok 5 "it stays in front when another app is opened" in_front org.classguard.mac
covered || fail "another app got above the lock"
pkill -9 -x ClassGuardMac
until_ok 30 "it comes back after a force quit" covered
live "{\"rev\":\"open\",$quiet}"
until_ok 10 "unlocking uncovers the screen" not covered

echo "== A lock ends by itself"
live "{\"rev\":\"short\",\"lock\":{\"message\":null,\"seconds\":6},\"blocked_apps\":[],\"chrome_only\":false,\"send_screen\":null,\"send_apps\":false}"
until_ok 6 "the lock starts" covered
until_ok 12 "the lock runs out without the server" not covered

echo "== A teacher blocks an app"
open -b "$game"
until_ok 20 "Calculator opens" running Calculator
live "{\"rev\":\"block\",\"lock\":null,\"blocked_apps\":[{\"id\":\"$game\",\"name\":\"Calculator\",\"seconds\":600}],\"chrome_only\":false,\"send_screen\":null,\"send_apps\":false}"
until_ok 25 "Calculator is closed" not running Calculator
open -b "$game" || true
sleep 1
screencapture -x "$shots/blocked.png"
until_ok 10 "it is closed again when it is opened" not running Calculator
running TextEdit || fail "an app that was not blocked was closed"
live "{\"rev\":\"allowed\",\"lock\":null,\"blocked_apps\":[],\"chrome_only\":false,\"send_screen\":null,\"send_apps\":true}"
until_ok 10 "the Mac lists its open apps" received apps.json
grep -q com.apple.TextEdit "$work/apps.json" || fail "TextEdit is missing from the list"
live "{\"rev\":\"quiet\",$quiet}"
sleep 1
open -b "$game"
sleep 6
running Calculator || fail "Calculator is still blocked"

echo "== Only Chrome"
if [ -d "/Applications/Google Chrome.app" ]; then
  open -a Safari
  until_ok 20 "Safari opens" running Safari
  live "{\"rev\":\"chrome\",\"lock\":null,\"blocked_apps\":[],\"chrome_only\":true,\"send_screen\":null,\"send_apps\":false}"
  until_ok 25 "Safari is closed" not running Safari
  open -a "Google Chrome"
  open -a Safari || true
  sleep 1
  until_ok 10 "Safari is closed again when it is opened" not running Safari
  running "Google Chrome" || fail "Chrome was closed too"
  running TextEdit || fail "an app that is no browser was closed"
  pkill -x "Google Chrome" || true
  live "{\"rev\":\"any\",$quiet}"
  sleep 1
else
  echo "::warning::Chrome is not installed here, so closing other browsers was not tried."
fi

echo "== The setup screen, while Screen Recording is off"
settings "$permission_off"
launchctl kickstart -k "gui/$(id -u)/$label"
sleep 3
if [ "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["screen_recording"])' "$work/check-in.json")" = True ]; then
  echo "::warning::This Mac already allows Screen Recording, so the setup screen was not tried."
else
  until_ok 30 "it covers every display" covered
  screencapture -x "$shots/setup.png"
  open -a Safari
  sleep 2
  until_ok 5 "it stays in front of a browser" in_front org.classguard.mac
  covered || fail "a browser got above the setup screen"
  settings "$setup_off"
  launchctl kickstart -k "gui/$(id -u)/$label"
  until_ok 30 "turning it off uncovers the screen" not covered
fi

echo "== The live screen"
# Started from here, the app has the permission that this script has.
launchctl bootout "gui/$(id -u)/$label"
sleep 2
settings "$setup_off"
"$app" & own_copy=$!
sleep 6
if [ "$("$app" --check-permission)" = granted ]; then
  live "{\"rev\":\"look\",\"lock\":null,\"blocked_apps\":[],\"chrome_only\":false,\"send_screen\":\"full\",\"send_apps\":false}"
  until_ok 20 "a picture of the screen arrives" received screen.json
  live "{\"rev\":\"done\",$quiet}"
  python3 - "$work/screen.json" "$shots/live-screen.jpg" <<'PY'
import base64, json, sys
screen = json.load(open(sys.argv[1]))
data = base64.b64decode(screen['data_url'].split(',')[1])
assert data[:2] == b'\xff\xd8' and len(data) > 5000, len(data)
open(sys.argv[2], 'wb').write(data)
print(screen['size'], len(data), 'bytes')
PY
else
  echo "::warning::Screen Recording is not allowed here, so the live screen was not tried."
fi
echo "All app checks passed."
