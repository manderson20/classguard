#!/bin/bash
# Tries the screens of a signed build with a person at this Mac: turning on the
# real permissions, turning one off again, and a teacher's lock. A stand-in for the
# ClassGuard server runs on this Mac too. Removes everything afterwards.
#   bash packaging/test-setup.sh
#   bash packaging/test-setup.sh --only-lock    a teacher's lock, in about 2 minutes
# The setup screen covers this Mac during the test. It ends by itself after
# about 12 minutes at most, or 14 if this script was stopped. To get out early,
# press Control-Option-Command-U and type setup-test-code.
# With the test profile from an MDM, a standard account can do all of it.
# Without it, macOS asks for an administrator, as it would on a student's Mac.
set -uo pipefail
if [ "$(id -u)" -ne 0 ]; then
  # Checked here, before anyone is asked for a password. The whole list is read
  # first: with pipefail, "grep -q" in a pipe can make a match look like none.
  if [ -e "/Library/Managed Preferences/org.classguard.mac.plist" ]; then
    profiles=$(system_profiler SPConfigurationProfileDataType 2>/dev/null)
    if [[ "$profiles" != *"ClassGuard setup TEST"* ]]; then
      echo "This Mac has a ClassGuard profile, but not \"ClassGuard setup TEST\". Nothing was changed."
      exit 1
    fi
  fi
  # Another account can't open this one's folders, so it gets a copy.
  here=$(cd "$(dirname "$0")/.." && pwd)
  copy=$(mktemp -d /Users/Shared/classguard-setup.XXXXXX) || exit 1
  : > "$copy/log"
  tail -f "$copy/log" > >(tee "$here/setup-test.txt") & follow=$!
  trap 'kill "$follow" 2>/dev/null; rm -rf "$copy"' EXIT
  cp -R "$here/dist" "$here/packaging" "$copy/" && echo "${1:-}" > "$copy/mode" && chmod -R a+rX "$copy" || exit 1
  osascript - "$copy/packaging/test-setup.sh" "$copy/log" <<'APPLESCRIPT'
on run {script_file, log_file}
  do shell script "bash " & quoted form of script_file & " > " & quoted form of log_file & " 2>&1" with prompt "ClassGuard wants to test its setup screen on this Mac." with administrator privileges
end run
APPLESCRIPT
  status=$?
  sleep 2
  exit "$status"
fi
cd "$(dirname "$0")/.."
mode=$(cat mode 2>/dev/null)
bundle=/Applications/ClassGuard.app
prefs=/Library/Preferences/org.classguard.mac
managed="/Library/Managed Preferences/org.classguard.mac"
# The test profile points at the stand-in server.
with_profile=
[ "$(defaults read "$managed" ServerURL 2>/dev/null)" != http://localhost:8444 ] || with_profile=yes
if [ -e "$bundle" ] || [ -e "$prefs.plist" ] || { [ -z "$with_profile" ] && [ -e "$managed.plist" ]; }; then
  echo "ClassGuard is already on this Mac. This test would replace its settings, so nothing was changed."
  exit 1
fi
uid=$(stat -f %u /dev/console)
[ "$uid" -ge 500 ] || { echo "Sign in to this Mac first."; exit 1; }

# Root's own temporary folder is closed to the person who is signed in.
work=$(mktemp -d /private/tmp/classguard-setup.XXXXXX) || exit 1
chmod 755 "$work"
failures=0
as_user() { launchctl asuser "$uid" sudo -u "#$uid" "$@"; }
note() { echo "$(date +%H:%M:%S) $*"; }
check() { # MESSAGE COMMAND...
  local message=$1; shift
  if "$@"; then note "  ok: $message"; else note "  FAILED: $message"; failures=$((failures + 1)); fi
}
within() { # SECONDS COMMAND...
  local until=$((SECONDS + $1)); shift
  until "$@"; do [ "$SECONDS" -lt "$until" ] && [ "$SECONDS" -lt 840 ] || return 1; sleep 0.5; done
}
seen=
state() { cat "$work/state" 2>/dev/null; }
is() { # PATTERN: what the app says about the two permissions
  local now; now=$(state)
  [ "$now" = "$seen" ] || { seen=$now; note "  the app says: Screen Recording ${now% *}, Location ${now#* }"; }
  [[ "$now" == $1 ]]
}
covering() { [ "$(as_user "$work/windows")" = yes ]; }
# Not while macOS's own lock screen is up, which hides every window.
uncovered() { [ "$(as_user "$work/windows")" = no ]; }
codes() { # What was typed so far: never the code itself, only whether it was right.
  [ ! -s "$work/codes" ] || sed 's/^/  a code was typed: /' "$work/codes" | while read -r line; do note "  $line"; done
}
says() { as_user osascript -e "display dialog \"$1\" with title \"ClassGuard test\" buttons {\"OK\"} default button 1 giving up after 90" >/dev/null 2>&1 & }

cat > "$work/server.py" <<'PY'
import http.server, json, os, sys, time
import hashlib
# Like backend/src/services/staffCodes.js, for one code: setup-test-code.
def staff_codes(serial):
    slow = hashlib.pbkdf2_hmac('sha256', b'setuptestc0de', b'salt', 1000).hex()
    print_ = hashlib.sha256(f'{slow}:{serial.upper()}'.encode()).hexdigest()
    return {'salt': 'salt', 'rounds': 1000, 'lock': [print_], 'setup': [print_]}
work = sys.argv[1]
setup = sys.argv[2] != '--only-lock'
settings = {'gate_enabled': setup, 'gate_location': setup, 'gate_administrators': True,
            'organization_name': 'Setup test'}
class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def do_GET(self): self.answer({'version': None})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        what = self.path.rsplit('/', 1)[-1]
        if what == 'check-in':
            with open(work + '/state.new', 'w') as f: print(body.get('screen_recording'), body.get('location_status'), file=f)
            os.replace(work + '/state.new', work + '/state')
            return self.answer({**settings, 'staff_codes': staff_codes(body['serial_number'])})
        if what == 'live':
            # The file holds how many seconds the lock lasts. None: no lock.
            until = time.time() + 25
            while True:
                try: lock = open(work + '/lock').read().strip()
                except OSError: lock = ''
                if 'rev' + lock != body.get('rev') or time.time() > until: break
                time.sleep(0.2)
            return self.answer({'rev': 'rev' + lock, 'lock': {'id': lock, 'by': 'Terry Teacher', 'message': 'This is a test. Click Teacher Override, type setup-test-code and press Return.', 'seconds': int(lock)} if lock else None,
                                'blocked_apps': [], 'chrome_only': False, 'send_screen': None, 'send_apps': False})
        if what == 'override':
            right = bool(body.get('ok') and body.get('proof'))
            with open(work + '/codes', 'a') as f: print(time.strftime('%T'), body.get('screen'), 'right' if right else 'WRONG', file=f)
            if right: open(work + '/override-ok', 'w').close()
        if what == 'site-filter': return self.answer({'on': False, 'administrators': True, 'rev': '1'})
        self.answer({'ok': True})
    def answer(self, value):
        data = json.dumps(value).encode()
        self.send_response(200)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        try: self.wfile.write(data)
        except OSError: pass
    def log_message(self, *args): pass
http.server.ThreadingHTTPServer(('127.0.0.1', 8444), Handler).serve_forever()
PY
cat > "$work/windows.swift" <<'SWIFT'
import AppKit
// Does ClassGuard cover every display above all other apps?
let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
var count: UInt32 = 0
CGGetActiveDisplayList(0, nil, &count)
var displays = [CGDirectDisplayID](repeating: 0, count: Int(count))
CGGetActiveDisplayList(count, &displays, &count)
let covers = windows.filter { ($0[kCGWindowOwnerName as String] as? String)?.hasPrefix("ClassGuard") == true
    && ($0[kCGWindowLayer as String] as? Int ?? 0) >= NSWindow.Level.screenSaver.rawValue }
    .map { CGRect(dictionaryRepresentation: $0[kCGWindowBounds as String] as! CFDictionary) ?? .zero }
let session = CGSessionCopyCurrentDictionary() as? [String: Any]
if displays.isEmpty || session?["CGSSessionScreenIsLocked"] as? Bool == true { print("locked"); exit(0) }
print(displays.allSatisfy { covers.contains(CGDisplayBounds($0)) } ? "yes" : "no")
SWIFT
swiftc -o "$work/windows" "$work/windows.swift" || exit 1
chmod 755 "$work/windows"

servers="classguard-setup\.[A-Za-z0-9]+/server\.py"
stop_server() {
  pkill -f "$servers" 2>/dev/null
  for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -f "$servers" >/dev/null || return 0; sleep 0.5; done
  pkill -9 -f "$servers"
}
start_server() { python3 "$work/server.py" "$work" "$mode" & }
answers() { curl -fsS --max-time 2 http://localhost:8444/ >/dev/null 2>&1; }
finish() {
  echo "Removing the test"
  # The filter needs an answer to be removed cleanly, so the server goes last.
  bash packaging/uninstall.sh
  if [ ! -e "$bundle" ] && [ -n "${watchdog:-}" ]; then pkill -P "$watchdog"; kill "$watchdog"; rm -rf "$guard"; fi 2>/dev/null
  stop_server
  tccutil reset ScreenCapture org.classguard.mac >/dev/null 2>&1
  rm -rf "$work"
  ! answers || echo "  STILL THERE: the stand-in server"
  for left in "$bundle" "$prefs.plist" /Library/ClassGuard /Library/LaunchAgents/org.classguard.mac.agent.plist; do
    [ ! -e "$left" ] || echo "  STILL THERE: $left"
  done
  systemextensionsctl list 2>/dev/null | grep org.classguard | sed 's/^/  macOS still lists the filter: /'
}
stop_server # one that an earlier try left behind
start_server
trap finish EXIT
trap 'exit 1' INT TERM HUP
within 15 answers || { echo "FAILED: the stand-in server did not start."; exit 1; }
tccutil reset ScreenCapture org.classguard.mac >/dev/null 2>&1
if [ -n "$with_profile" ]; then
  echo "With the profile from the MDM, as on a student's Mac."
else
  echo "Without a profile, so macOS wants an administrator for the permissions."
  defaults write "$prefs" ServerURL http://localhost:8444
  defaults write "$prefs" EnrollmentKey test-key
  chmod 644 "$prefs.plist"
fi
# Uncovers this Mac even if this script is stopped or hangs.
guard=$(mktemp -d /private/var/root/classguard-setup.XXXXXX) || exit 1
cp packaging/uninstall.sh "$guard/"
nohup bash -c 'sleep 960; bash "$1/uninstall.sh"; rm -rf "$1"' _ "$guard" >/dev/null 2>&1 &
watchdog=$!
installer -pkg dist/ClassGuard.pkg -target / || exit 1

SECONDS=0
if [ "$mode" != --only-lock ]; then
check "the setup screen covers the Mac" within 60 covering
check "Screen Recording starts off" within 20 is "False *"
is "* granted" && note "  Location was already on for ClassGuard, so that part isn't tested."
note "Turn on everything on the list."
check "both permissions are on" within 540 is "True granted"
check "the setup screen goes away by itself" within 15 uncovered
if [ "$failures" -eq 0 ]; then
  says "That worked. Now open System Settings > Privacy & Security > Screen & System Audio Recording and turn ClassGuard OFF. The setup screen should come back."
  check "the app sees that it was turned off" within 180 is "False *"
  check "the setup screen comes back" within 15 covering
  note "Turn it on again."
  check "the app sees that it is on again" within 180 is "True *"
  check "the setup screen goes away again" within 15 uncovered
fi
else
  check "the app is running" within 60 test -s "$work/state"
fi
if [ "$failures" -eq 0 ]; then
  says "Now a teacher's lock. In a few seconds this Mac is locked. Click Teacher Override, type setup-test-code and press Return."
  sleep 8
  echo 600 > "$work/lock"
  check "a teacher's lock covers the Mac" within 15 covering
  check "the override code unlocks it" within 240 test -e "$work/override-ok"
  check "the lock screen goes away" within 5 uncovered
  codes
  sleep 3
  check "it stays unlocked" uncovered
  echo 700 > "$work/lock"
  check "the teacher can lock it again" within 15 covering
  : > "$work/lock"
  check "the teacher's Unlock works" within 15 uncovered
fi
check "only one ClassGuard runs" test "$(pgrep -x ClassGuardMac | wc -l | tr -d ' ')" -eq 1
echo
if [ "$failures" -eq 0 ]; then echo "All setup checks passed."; else echo "$failures setup checks FAILED."; fi
says "The test is finished. ClassGuard is being removed from this Mac."
exit "$failures"
