#!/bin/bash
# Tries the site filter of a signed build on this Mac, against a stand-in for
# the ClassGuard server that runs on this Mac too. Then removes everything.
#   bash packaging/test-filter.sh
# With an older signed, notarized package at dist/old.pkg that has another filter
# version, it also tries a real update of the filter.
# macOS asks for an administrator in its own window, so it also works from an
# account that isn't one. Results are also saved in filter-test.txt.
# macOS asks you to allow the filter once. If an MDM manages this Mac, it can
# refuse instead: then push the test profile first (see the README).
set -uo pipefail
if [ "$(id -u)" -ne 0 ]; then
  # Another account can't open this one's folders, so it gets a copy.
  here=$(cd "$(dirname "$0")/.." && pwd)
  copy=$(mktemp -d /Users/Shared/classguard-filter.XXXXXX) || exit 1
  : > "$copy/log"
  tail -f "$copy/log" > >(tee "$here/filter-test.txt") & follow=$!
  trap 'kill "$follow" 2>/dev/null; rm -rf "$copy"' EXIT
  cp -R "$here/dist" "$here/packaging" "$copy/" && chmod -R a+rX "$copy" || exit 1
  osascript - "$copy/packaging/test-filter.sh" "$copy/log" <<'APPLESCRIPT'
on run {script_file, log_file}
  do shell script "bash " & quoted form of script_file & " > " & quoted form of log_file & " 2>&1" with prompt "ClassGuard wants to test its site filter on this Mac." with administrator privileges
end run
APPLESCRIPT
  status=$?
  sleep 2
  exit "$status"
fi
cd "$(dirname "$0")/.."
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
[[ "$(codesign -d --entitlements - dist/ClassGuard.app 2>/dev/null)" == *system-extension.install* ]] ||
  { echo "dist/ClassGuard.app is not a signed build with the filter in it."; exit 1; }

# Root's own temporary folder is closed to the person who is signed in.
work=$(mktemp -d /private/tmp/classguard-filter.XXXXXX) || exit 1
chmod 755 "$work"
failures=0
as_user() { launchctl asuser "$uid" sudo -u "#$uid" "$@"; }
check() { # MESSAGE COMMAND...
  local message=$1; shift
  if "$@"; then echo "  ok: $message"; else echo "  FAILED: $message"; failures=$((failures + 1)); fi
}
not() { ! "$@"; }
opens() { as_user curl -sS -o /dev/null --max-time 12 "$1" 2>"$work/error"; }
# The way Safari and most Mac apps connect: macOS knows the name beforehand.
opens_like_safari() { as_user "$work/fetch" "$1"; }
within() { # SECONDS COMMAND...
  local until=$((SECONDS + $1)); shift
  until "$@"; do [ "$SECONDS" -lt "$until" ] || return 1; sleep 1; done
}
says() { echo "$1" > "$work/new" && mv "$work/new" "$work/rules.json"; }
asked_since() { [ "$(wc -l < "$work/log")" -gt "$1" ]; }

cat > "$work/server.py" <<'PY'
import http.server, json, os, sys, time
work = sys.argv[1]
class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def do_GET(self): self.answer({'version': None})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        what = self.path.rsplit('/', 1)[-1]
        if what == 'check-in':
            error = body.get('site_filter_error')
            if error: print('  the app says:', error, flush=True)
            if error and ('error 10.' in error or 'MDM' in error and 'refuses' in error): open(work + '/refused', 'w').close()
            with open(work + '/update.new', 'w') as f: print(body.get('filter_update'), file=f)
            os.replace(work + '/update.new', work + '/update')
            return self.answer({'gate_enabled': False, 'organization_name': 'Test', 'filter_update_time': open(work + '/when').read().strip()})
        if what == 'live':
            time.sleep(0 if not body.get('rev') else 25)
            return self.answer({'rev': '1', 'lock': None, 'blocked_apps': [], 'chrome_only': False, 'send_screen': None, 'send_apps': False})
        if what != 'site-filter': return self.answer({'ok': True})
        rules = json.load(open(work + '/rules.json'))
        host = body.get('host') or ''
        with open(work + '/log', 'a') as log: print(host or '-', body.get('app'), file=log)
        answer = {'on': rules['on'], 'administrators': True, 'rev': rules['rev']}
        if host: answer.update(blocked=any(host == b or host.endswith('.' + b) for b in rules['blocked']), seconds=300)
        self.answer(answer)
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
cat > "$work/fetch.swift" <<'SWIFT'
import Foundation
let done = DispatchSemaphore(value: 0)
var ok = false
var request = URLRequest(url: URL(string: CommandLine.arguments[1])!)
request.timeoutInterval = 12
URLSession(configuration: .ephemeral).dataTask(with: request) { _, response, _ in ok = response != nil; done.signal() }.resume()
done.wait()
exit(ok ? 0 : 1)
SWIFT
swiftc -o "$work/fetch" "$work/fetch.swift" || exit 1
chmod 755 "$work/fetch"
says '{"on":true,"rev":"1","blocked":["example.org"]}'
: > "$work/log"
echo later > "$work/when"

echo "Before the filter"
check "example.com opens" opens https://example.com
check "example.org opens" opens https://example.org
[ "$failures" -eq 0 ] || { echo "This Mac can't reach the test sites, so there is nothing to test."; exit 1; }
# Apple's python3 is a launcher, so stopping what was started isn't enough.
servers="classguard-filter\.[A-Za-z0-9]+/server\.py"
stop_server() {
  pkill -f "$servers" 2>/dev/null
  for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -f "$servers" >/dev/null || return 0; sleep 0.5; done
  pkill -9 -f "$servers"
}
start_server() { python3 "$work/server.py" "$work" & }
answers() { curl -fsS --max-time 2 http://localhost:8444/ >/dev/null 2>&1; }
finish() {
  echo "Removing the test"
  # The filter needs an answer to be removed cleanly, so the server goes last.
  bash packaging/uninstall.sh
  stop_server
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
if [ -z "$with_profile" ]; then
  defaults write "$prefs" ServerURL http://localhost:8444
  defaults write "$prefs" EnrollmentKey test-key
  defaults write "$prefs" SiteFilter -bool true
  chmod 644 "$prefs.plist"
fi
first=dist/ClassGuard.pkg
[ ! -e dist/old.pkg ] || first=dist/old.pkg
installer -pkg "$first" -target / || exit 1

echo
if [ -n "$with_profile" ]; then
  echo "The profile from the MDM allows the filter, so nobody has to."
else
  echo ">> macOS asks to allow the filter. Click Open System Settings and turn on ClassGuard,"
  echo ">> or go to General > Login Items & Extensions > Network Extensions. Then click Allow"
  echo ">> when it asks if ClassGuard may filter network content. An account that is no administrator needs"
  echo ">> an administrator's name and password for this."
fi
settled() { [ -s "$work/log" ] || [ -e "$work/refused" ]; }
within 420 settled || { echo "FAILED: the filter did not start within 7 minutes."; systemextensionsctl list; exit 1; }
[ ! -e "$work/refused" ] || { echo "FAILED: this Mac's MDM doesn't allow the filter. Push the test profile first."; exit 1; }
sleep 2

if [ -e dist/old.pkg ]; then
  echo "Updating the filter"
  is() { [ "$(cat "$work/update" 2>/dev/null)" = "$1" ]; }
  is_new() { systemextensionsctl list 2>/dev/null | grep "org.classguard.mac.filter" | grep "activated enabled" | grep -qF "($wanted)"; }
  info=dist/ClassGuard.app/Contents/Library/SystemExtensions/org.classguard.mac.filter.systemextension/Contents/Info.plist
  wanted="$(plutil -extract CFBundleShortVersionString raw "$info")/$(plutil -extract CFBundleVersion raw "$info")"
  check "the old filter blocks" not opens https://example.org
  old=$(pgrep -x ClassGuardFilter)
  installer -pkg dist/ClassGuard.pkg -target / || exit 1
  check "the new filter waits during school" within 90 is waiting
  check "the old one keeps running" test "$(pgrep -x ClassGuardFilter)" = "$old"
  check "and keeps blocking" not opens https://example.org
  # How long connections are interrupted.
  (while sleep 1 && [ ! -e "$work/stop" ] && [ -d "$work" ]; do opens https://example.com && echo ok || echo "no $(date +%T)"; done > "$work/during") & watcher=$!
  echo now > "$work/when"
  check "it goes in when asked to" within 120 is_new
  sleep 20
  touch "$work/stop"; wait "$watcher"
  echo "  an allowed site failed $(grep -c no "$work/during") of $(grep -c . "$work/during") times while it was replaced"
  sleep 60
  if is restart; then echo "  macOS WANTS A RESTART to finish this."; else echo "  macOS didn't ask for a restart."; fi
  systemextensionsctl list 2>/dev/null | grep org.classguard | sed 's/^/  /'
  check "the blocked site is blocked" within 45 not opens https://example.org
  check "the allowed site opens" opens https://example.com
  new=$(pgrep -x ClassGuardFilter)
  installer -pkg dist/ClassGuard.pkg -target / || exit 1
  sleep 75
  check "the same filter version is left alone by an app update" test "$(pgrep -x ClassGuardFilter)" = "$new"
fi

echo "With the filter on"
check "an allowed site opens" opens https://example.com
check "a blocked site doesn't (encrypted, name read from the connection)" not opens https://example.org
check "a blocked site doesn't (www)" not opens https://www.example.org
check "a blocked site doesn't (not encrypted)" not opens http://example.org
check "an allowed site opens the way Safari does it" opens_like_safari https://example.com
check "a blocked site doesn't, the way Safari does it" not opens_like_safari https://example.org
check "a big download works" opens https://www.apple.com/macos/
check "the app's name was seen" grep -q "com.apple.curl" "$work/log"
check "the system itself is left alone" curl -sS -o /dev/null --max-time 12 https://example.org
for site in https://www.wikipedia.org https://www.nasa.gov https://www.python.org https://developer.apple.com https://github.com; do
  took=$(as_user curl -sS -o /dev/null --max-time 12 -w '%{time_appconnect}' "$site" 2>/dev/null || echo 99)
  echo "  $site: ${took}s to connect"
done

echo "When the rules change"
says '{"on":true,"rev":"2","blocked":["example.com"]}'
check "a site that is allowed again opens within 30 seconds" within 30 opens https://example.org
check "a newly blocked site doesn't open" not opens https://example.com

echo "Without the server"
stop_server
check "the server is really gone" not answers
check "a new site still opens" opens https://www.iana.org
check "the next one too, without a wait" as_user curl -sS -o /dev/null --max-time 3 https://www.ietf.org
start_server
lines=$(wc -l < "$work/log")
check "it filters again after the server is back" within 45 asked_since "$lines"
sleep 1
check "the blocked site is blocked again" not opens https://example.com

echo "Turned off on the server"
says '{"on":false,"rev":"3","blocked":["example.com"]}'
check "everything opens within 30 seconds" within 30 opens https://example.com

crashes=$(find /Library/Logs/DiagnosticReports -name 'ClassGuardFilter*' -mmin -30 2>/dev/null | wc -l | tr -d ' ')
check "the filter never crashed" test "$crashes" -eq 0
echo
if [ "$failures" -eq 0 ]; then echo "All filter checks passed."; else echo "$failures filter checks FAILED."; fi
exit "$failures"
