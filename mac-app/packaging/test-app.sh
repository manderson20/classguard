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
  echo "-- in front: $("$work/windows" front)"
  echo "-- windows"; "$work/windows" all || true
  echo "-- ClassGuard processes: $(pgrep -x ClassGuardMac | tr '\n' ' ')"
  echo "-- requests"; tail -20 "$work/log" || true
  echo "-- app"; launchctl print "gui/$(id -u)/$label" | grep -E "state|pid|last exit" || true
  # What it is busy with, if it doesn't answer.
  sample ClassGuardMac 1 2>/dev/null | sed -n '/Call graph/,/Total number/p' | head -45 || true
  ps -Ao pid,%cpu,comm | grep ClassGuard || true
  log show --last 1m --style compact --predicate 'process == "ClassGuardMac" AND messageType >= 16' | tail -5 || true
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
# Opens an app without waiting forever for it to say that it has started.
open() { perl -e 'alarm 20; exec @ARGV' /usr/bin/open "$@" || echo "open $* did not finish"; }
covered() { [ "$("$work/windows" covering)" = yes ]; }
in_front() { [ "$("$work/windows" front)" = "$1" ]; }
# Other apps keep opening, and ClassGuard has to get the keyboard back each time.
stays_in_front() {
  local round
  for round in 1 2 3 4 5; do
    for name in TextEdit Safari; do
      open -a "$name"
      sleep 1
      until_ok 5 "it stays in front of $name, round $round" in_front org.classguard.mac
      covered || fail "$name got above ClassGuard"
    done
  done
  [ "$(pgrep -x ClassGuardMac | wc -l)" -eq 1 ] || fail "more than one copy of ClassGuard is running"
}
received() { [ -s "$work/$1" ]; }
# What the server says from now on: check-in settings, then the live answer.
settings() { echo "$1" > "$work/settings.json"; }
live() { echo "$1" > "$work/live.new" && mv "$work/live.new" "$work/live.json"; }
quiet='"lock":null,"blocked_apps":[],"chrome_only":false,"send_screen":null,"send_apps":false'
# Types like a person. Needs this script to have the Accessibility permission.
press() { osascript -e "tell application \"System Events\" to $1" >/dev/null && sleep 0.5; }
can_type() { osascript -e 'tell application "System Events" to key up shift' >/dev/null 2>&1; }
type_code() { press "keystroke \"$1\"" && press "key code 36"; }
permission_off='{"gate_enabled":true,"gate_administrators":true,"organization_name":"Example School"}'
setup_off='{"gate_enabled":false,"gate_administrators":true,"organization_name":"Example School"}'

cat > "$work/windows.swift" <<'SWIFT'
import AppKit
// "covering": does ClassGuard cover every display above all other apps?
// "out-of-sight <process>": is none of its windows visible, or each below one of
// ClassGuard's? "front": the bundle ID of the app that gets the keyboard. "all": a list.
let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
func bounds(_ w: [String: Any]) -> CGRect { CGRect(dictionaryRepresentation: w[kCGWindowBounds as String] as! CFDictionary) ?? .zero }
let owner = { (w: [String: Any]) in w[kCGWindowOwnerName as String] as? String ?? "" }
if CommandLine.arguments.count == 3 {
    // From front to back.
    let open = windows.indices.contains { i in
        owner(windows[i]) == CommandLine.arguments[2] && !windows[..<i].contains { owner($0).hasPrefix("ClassHawk") && bounds($0).contains(bounds(windows[i])) }
    }
    print(open ? "no" : "yes")
    exit(0)
}
switch CommandLine.arguments.last {
case "covering":
    var count: UInt32 = 0
    CGGetActiveDisplayList(0, nil, &count)
    var displays = [CGDirectDisplayID](repeating: 0, count: Int(count))
    CGGetActiveDisplayList(count, &displays, &count)
    let covers = windows.filter { ($0[kCGWindowOwnerName as String] as? String)?.hasPrefix("ClassHawk") == true
        && ($0[kCGWindowLayer as String] as? Int ?? 0) >= NSWindow.Level.screenSaver.rawValue }.map(bounds)
    print(!displays.isEmpty && displays.allSatisfy { covers.contains(CGDisplayBounds($0)) } ? "yes" : "no")
case "front": print(NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "")
default:
    for w in windows { print(w[kCGWindowLayer as String] ?? "", w[kCGWindowOwnerName as String] ?? "", bounds(w)) }
}
SWIFT
swiftc -o "$work/windows" "$work/windows.swift"

echo "== Stand-in server"
# Without encryption: this Mac's trust settings can't be changed without a person.
settings "$setup_off"
live "{\"rev\":\"0\",$quiet}"
cat > "$work/server.py" <<'PY'
import http.server, json, socketserver, sys, time
import hashlib
# Like backend/src/services/staffCodes.js, for one code: setup-test-code.
def staff_codes(serial):
    slow = hashlib.pbkdf2_hmac('sha256', b'setuptestc0de', b'salt', 1000).hex()
    print_ = hashlib.sha256(f'{slow}:{serial.upper()}'.encode()).hexdigest()
    return {'salt': 'salt', 'rounds': 1000, 'lock': [print_], 'setup': [print_]}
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
            use = body.get('app_use') or {}
            with open(f'{work}/app-use', 'a') as file:
                for e in use.get('entries', []): print(e['id'], 'front' if e['seconds'] else 'background', file=file)
            return self.answer({**read('settings.json'), 'staff_codes': staff_codes(body['serial_number']),
                                'app_use_received': use.get('batch'), 'server_time': time.time()})
        if what == 'override':
            json.dump(body, open(f"{work}/override-{'ok' if body['ok'] else 'wrong'}.json", 'w'))
            return self.answer({'ok': True})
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
# Without looking up this Mac's name, for which macOS asks a question in front of
# the app under test.
class Server(http.server.ThreadingHTTPServer):
    def server_bind(self):
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]
server = Server(('127.0.0.1', 8444), Handler)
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
curl -fsS --retry 10 --retry-connrefused http://localhost:8444/api/v1/mac-app/update
sudo defaults write "$prefs" ServerURL http://localhost:8444
sudo defaults write "$prefs" EnrollmentKey test-key
sudo chmod 644 "$prefs.plist"

echo "== Install"
sudo installer -allowUntrusted -pkg dist/ClassGuard.pkg -target /
bundle=/Applications/ClassGuard.app
[ -x "$bundle/Contents/Library/SystemExtensions/org.classguard.mac.filter.systemextension/Contents/MacOS/ClassGuardFilter" ] ||
  fail "the site filter is missing from the app"
grep -Eqx '[0-9a-f]{64}' /Library/ClassGuard/device-key || fail "this Mac has no key of its own"
shown=$(osascript -l JavaScript -e 'ObjC.import("Foundation"); $.NSFileManager.defaultManager.displayNameAtPath("/Applications/ClassGuard.app").js')
[ "${shown%.app}" = ClassHawk ] || fail "macOS shows the app as $shown"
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
live "{\"rev\":\"lock\",\"lock\":{\"id\":\"1\",\"by\":\"Terry Teacher\",\"message\":\"Eyes up, please\",\"seconds\":600},\"blocked_apps\":[],\"chrome_only\":false,\"send_screen\":null,\"send_apps\":false}"
until_ok 10 "the lock covers every display" covered
until_ok 5 "ClassGuard gets the keyboard" in_front org.classguard.mac
screencapture -x "$shots/locked.png"
stays_in_front
pkill -9 -x ClassGuardMac
until_ok 30 "it comes back after a force quit" covered
live "{\"rev\":\"open\",$quiet}"
until_ok 10 "unlocking uncovers the screen" not covered

echo "== Teacher Override"
if can_type; then
  live "{\"rev\":\"lock2\",\"lock\":{\"id\":\"2\",\"by\":\"Terry Teacher\",\"message\":null,\"seconds\":600},\"blocked_apps\":[],\"chrome_only\":false,\"send_screen\":null,\"send_apps\":false}"
  until_ok 10 "the lock covers the screen" covered
  until_ok 5 "ClassGuard gets the keyboard" in_front org.classguard.mac
  press 'keystroke "u" using {control down, option down, command down}'
  type_code wrong-test-code
  screencapture -x "$shots/override.png"
  covered || fail "a wrong code unlocked the Mac"
  until_ok 5 "the server hears about the wrong code" received override-wrong.json
  type_code setup-test-code
  until_ok 5 "the override code unlocks the Mac" not covered
  until_ok 5 "the server hears about it" received override-ok.json
  grep -Eq '"proof": "[0-9a-f]{64}"' "$work/override-ok.json" || fail "the report does not say whose code it was"
  grep -q setup-test-code "$work/override-ok.json" && fail "the code itself was sent"
  live "{\"rev\":\"lock2b\",\"lock\":{\"id\":\"2\",\"by\":\"Terry Teacher\",\"message\":null,\"seconds\":596},\"blocked_apps\":[],\"chrome_only\":true,\"send_screen\":null,\"send_apps\":false}"
  sleep 3
  covered && fail "the lock came back after Teacher Override"
  live "{\"rev\":\"lock3\",\"lock\":{\"id\":\"3\",\"by\":\"Terry Teacher\",\"message\":null,\"seconds\":600},\"blocked_apps\":[],\"chrome_only\":false,\"send_screen\":null,\"send_apps\":false}"
  until_ok 10 "a new lock covers the Mac again" covered
  # Like a person: a real click on the button right away, then slowly, key by key,
  # starting before the box may be ready.
  rm -f "$work"/override-*.json
  osascript <<'OSA' || fail "Teacher Override could not be clicked"
tell application "System Events"
  set gate to first process whose bundle identifier is "org.classguard.mac"
  set found to missing value
  repeat with i from 1 to count of windows of gate
    set parts to entire contents of window i of gate
    repeat with n from 1 to count of parts
      set part to item n of parts
      try
        if role of part is "AXButton" and (name of part is "Teacher Override" or title of part is "Teacher Override") then set found to part
      end try
    end repeat
  end repeat
  set {x, y} to position of found
  set {w, h} to size of found
  click at {x + w div 2, y + h div 2}
  repeat with letter in characters of "setup-test-code"
    keystroke letter
    delay 0.4
  end repeat
  key code 36
end tell
OSA
  until_ok 5 "a code that is typed slowly unlocks the Mac" not covered
  until_ok 5 "the server hears about that too" received override-ok.json
  [ ! -e "$work/override-wrong.json" ] || fail "the code was refused first"
  live "{\"rev\":\"lock4\",\"lock\":{\"id\":\"4\",\"by\":\"Terry Teacher\",\"message\":null,\"seconds\":600},\"blocked_apps\":[],\"chrome_only\":false,\"send_screen\":null,\"send_apps\":false}"
  until_ok 10 "the next lock covers the Mac" covered
  live "{\"rev\":\"open3\",$quiet}"
  until_ok 10 "unlocking uncovers the screen" not covered
else
  echo "::warning::This script may not type here, so Teacher Override was not tried."
fi

echo "== A lock ends by itself"
live "{\"rev\":\"short\",\"lock\":{\"id\":\"4\",\"by\":\"Terry Teacher\",\"message\":null,\"seconds\":6},\"blocked_apps\":[],\"chrome_only\":false,\"send_screen\":null,\"send_apps\":false}"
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

  echo "== A lockdown test"
  out_of_sight() { [ "$("$work/windows" out-of-sight "$1")" = yes ]; }
  # Apps with unsaved work, which ask instead of quitting. macOS can hide the one
  # with a sheet, and not the other.
  cat > "$work/essay.swift" <<'SWIFT'
import AppKit
final class Essay: NSObject, NSApplicationDelegate {
    var window: NSWindow!
    let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as! String
    func applicationDidFinishLaunching(_ note: Notification) {
        window = NSWindow(contentRect: NSRect(x: 300, y: 300, width: 500, height: 300), styleMask: [.titled], backing: .buffered, defer: false)
        window.title = name
        window.makeKeyAndOrderFront(nil)
    }
    func applicationShouldTerminate(_ app: NSApplication) -> NSApplication.TerminateReply {
        let alert = NSAlert()
        alert.messageText = "Do you want to save your essay?"
        if name == "EssayAlert" { alert.runModal(); return .terminateCancel }
        alert.beginSheetModal(for: window) { _ in app.reply(toApplicationShouldTerminate: false) }
        return .terminateLater
    }
}
let essay = Essay()
NSApplication.shared.delegate = essay
NSApp.setActivationPolicy(.regular)
NSApp.run()
SWIFT
  swiftc -o "$work/essay" "$work/essay.swift"
  for name in EssayAlert EssaySheet; do
    mkdir -p "$work/$name.app/Contents/MacOS"
    cp "$work/essay" "$work/$name.app/Contents/MacOS/$name"
    for entry in "Identifier string org.example.$name" "Name string $name" "Executable string $name" 'PackageType string APPL'; do
      /usr/libexec/PlistBuddy -c "Add :CFBundle$entry" "$work/$name.app/Contents/Info.plist" >/dev/null
    done
    codesign --force --sign - "$work/$name.app"
    open "$work/$name.app"
    until_ok 20 "$name opens" running "$name"
  done
  open -a Notes; open -b "$game"
  until_ok 20 "Notes opens" running Notes
  live "{\"rev\":\"test\",\"lock\":null,\"blocked_apps\":[],\"chrome_only\":true,\"test\":{\"id\":\"t1\",\"seconds\":600,\"allowed_apps\":[\"$game\"]},\"send_screen\":null,\"send_apps\":false}"
  sleep 3
  screencapture -x "$shots/test-warning.png"
  running Notes || fail "the student got no time to save"
  until_ok 20 "other apps close" not running Notes
  not out_of_sight EssayAlert || fail "the app with unsaved work was covered too early"
  for name in EssayAlert EssaySheet; do
    until_ok 30 "$name is out of sight" out_of_sight "$name"
    running "$name" || fail "$name lost its unsaved work"
  done
  open "$work/EssayAlert.app"
  sleep 3
  out_of_sight EssayAlert || fail "unsaved work came back in front"
  open -a Notes || true
  sleep 1
  screencapture -x "$shots/test.png"
  until_ok 10 "a new app closes at once" not running Notes
  running "Google Chrome" || fail "Chrome was closed"
  running Calculator || fail "an app that may stay open was closed"
  live "{\"rev\":\"over\",$quiet}"
  sleep 2
  open -a Notes
  sleep 6
  running Notes || fail "Notes still can't open after the test"
  until_ok 5 "unsaved work is back after the test" not out_of_sight EssayAlert
  pkill -x EssayAlert || true; pkill -x EssaySheet || true
  pkill -x Notes || true; pkill -x Calculator || true; pkill -x "Google Chrome" || true
  open -a TextEdit
else
  echo "::warning::Chrome is not installed here, so closing other browsers was not tried."
fi

echo "== App use"
settings "${setup_off%\}},\"record_app_use\":true}"
# Nobody touches this Mac. Like a video, this keeps the display on.
caffeinate -d -t 300 &
awake=$!
open -b "$game"
sleep 2
open -a TextEdit
# Each can take a minute: hearing what to record, and sending it.
until_ok 150 "the app in front is recorded" grep -qx 'com.apple.TextEdit front' "$work/app-use"
until_ok 5 "so is the one behind it" grep -qx "$game background" "$work/app-use"
not grep -q '^org.classguard.mac \|^com.apple.finder background' "$work/app-use" || fail "ClassGuard or Finder is listed"
kill "$awake"
settings "$setup_off"

echo "== The setup screen, while Screen Recording is off"
settings "$permission_off"
launchctl kickstart -k "gui/$(id -u)/$label"
sleep 3
if [ "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["screen_recording"])' "$work/check-in.json")" = True ]; then
  echo "::warning::This Mac already allows Screen Recording, so the setup screen was not tried."
else
  until_ok 30 "it covers every display" covered
  screencapture -x "$shots/setup.png"
  stays_in_front
  if can_type; then
    press 'keystroke "u" using {control down, option down, command down}'
    type_code setup-test-code
    until_ok 5 "the override code pauses setup" not covered
  fi
  settings "$setup_off"
  launchctl kickstart -k "gui/$(id -u)/$label"
  until_ok 30 "turning it off uncovers the screen" not covered
fi

echo "== Stopping the app"
# What a student can do in Terminal. The updater puts it right within a minute.
launchctl bootout "gui/$(id -u)/$label"
launchctl disable "gui/$(id -u)/$label"
until_ok 15 "the app can be unloaded" not running ClassGuardMac
until_ok 90 "it comes back by itself" running ClassGuardMac
sleep 3
kill -STOP "$(pgrep -x ClassGuardMac)"
paused() { [[ "$(ps -o state= -p "$(pgrep -x ClassGuardMac)")" == T* ]]; }
paused || fail "the app could not be paused"
until_ok 90 "a paused app runs again by itself" not paused
sudo launchctl bootout system/org.classguard.mac.updater

echo "== The live screen"
# Started from here, the app has the permission that this script has.
launchctl bootout "gui/$(id -u)/$label"
sleep 2
settings "$setup_off"
"$app" & own_copy=$!
sleep 6
if [ "$("$app" --check-permission)" = granted ]; then
  # A request before that is ignored. The server asks again while someone is looking.
  until_ok 60 "the app notices that it may record the screen" grep -q '"screen_recording": true' "$work/check-in.json"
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
