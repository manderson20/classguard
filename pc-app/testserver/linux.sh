#!/bin/bash
# Tries the installed Linux app on a real X11 desktop, with testserver as the
# ClassGuard server. Run as root with DISPLAY and XAUTHORITY of that desktop.
#   linux.sh <student's account> <folder for pictures> <folder with a newer version>
set -euo pipefail
student=$1 pictures=$2 newer=$3
api=http://127.0.0.1:8088/test
passed=0
state() { curl -fsS $api; }
tell() { curl -fsS $api -d "$1" >/dev/null; }
# wait_for <seconds> <what> <command...>
wait_for() {
  local until=$((SECONDS + $1)) what=$2; shift 2
  until "$@" >/dev/null 2>&1; do
    if ((SECONDS >= until)); then echo "FAILED: $what"; state; echo; import -window root "$pictures/failed.png" || true; exit 1; fi
    sleep 0.3
  done
  passed=$((passed + 1)); echo "ok $passed - $what"
}
is() { state | jq -e "$1"; }
not() { ! "$@"; }
lock() { tell "{\"control\":{\"lock\":{\"id\":\"$1\",\"by\":\"Terry Teacher\",\"message\":null,\"seconds\":600}}}"; }
unlock() { tell '{"control":{"lock":null}}'; }
picture() { import -window root "$pictures/$1.png"; }
# The lock screen's color in two corners.
covered() { for at in 3,3 "$(($(xdotool getdisplaygeometry | cut -d' ' -f1) - 4)),3"; do
  [ "$(import -window root -depth 8 png:- | convert png:- -format "%[hex:p{$at}]" info: | cut -c1-6)" = 0F1A2E ] || return 1; done; }
as_student() { runuser -u "$student" -- env DISPLAY="$DISPLAY" XAUTHORITY="$XAUTHORITY" "$@"; }
override() { # the button is in the middle, below the text
  local w h; read -r w h < <(xdotool getdisplaygeometry)
  xdotool mousemove $((w / 2)) $((h / 2 + 149)) click 1; sleep 0.5
}

wait_for 30 'the PC checks in, with who is signed in' is ".check_in.console_user == \"$student\" and .check_in.system == \"linux\" and .check_in.problem == \"\""
note=$(as_student mktemp)
as_student xterm -geometry 80x20+60+60 -e sh -c "cat > $note" & sleep 2
xdotool mousemove 200 200; sleep 0.3
xdotool type 'before'; xdotool key Return
wait_for 5 'the keyboard reaches an app' grep -q before "$note"
picture desktop

lock 1
wait_for 5 'a lock covers the screen' covered
xdotool mousemove 200 200 click 1; xdotool type 'sneaky'; xdotool key Return alt+Tab super ctrl+alt+Delete alt+F4; sleep 1
wait_for 1 'it stays, and no key reaches the app behind it' covered
not grep -q sneaky "$note" || { echo "FAILED: a key reached the app"; exit 1; }
not as_student pkill -9 classguard || { echo "FAILED: a student could stop ClassGuard"; exit 1; }
picture lock
tell '{"wanted":{"send_screen":"full","send_apps":true}}'
wait_for 5 'the picture for Live View and the open apps arrive' is '.pictures >= 1 and (.apps | map(.id) | index("xterm"))'
unlock
wait_for 5 'the teacher unlocks it' not covered
xdotool mousemove 200 200; sleep 0.3; xdotool type 'after'; xdotool key Return
wait_for 5 'the keyboard is free again' grep -q after "$note"

lock 2
wait_for 5 'it is locked again' covered
override; picture lock-code
xdotool type 'wrong1234'; xdotool key Return
wait_for 10 'a wrong code is reported' is '.overrides | length == 1 and .[0].ok == false'
picture lock-wrong-code
covered
xdotool type 'ABC-DEF-GH2'; xdotool key Return
wait_for 5 'the right code unlocks it' not covered
wait_for 10 'and is reported with proof of whose it was' is '.overrides | length == 2 and .[1].ok and (.[1].proof | length == 64) and .[1].lock_id == "2"'

tell '{"control":{"lock":null,"blocked_apps":[{"id":"xterm","name":"XTerm","seconds":600}]}}'
sleep 1; picture blocked-app
wait_for 30 'a blocked app closes' not pgrep -u "$student" -x xterm
as_student xterm & sleep 3
wait_for 5 'and closes at once when it is opened again' not pgrep -u "$student" -x xterm
tell '{"control":{"blocked_apps":[]}}'; sleep 2
as_student xterm & sleep 3
wait_for 2 'it opens again when the block is over' pgrep -u "$student" -x xterm

# What a lockdown test turns on, besides the lock in Chrome.
# GitHub's machines let everyone write in /opt, and then ClassGuard doesn't trust
# that this is Chrome.
stat -c '%A %U %n' /opt/google/chrome/chrome; chmod 755 /opt/google/chrome/chrome
as_student firefox >/dev/null 2>&1 &
wait_for 40 'another browser opens' pgrep -u "$student" -x 'firefox|firefox-bin'
# Without its sandbox, which needs the same rights in /opt.
profile=$(as_student mktemp -d)
as_student env -u XDG_CONFIG_HOME -u XDG_RUNTIME_DIR HOME="$(getent passwd "$student" | cut -d: -f6)" google-chrome --no-sandbox --no-first-run --user-data-dir="$profile" about:blank >/tmp/chrome.log 2>&1 & sleep 8
pgrep -u "$student" -x chrome >/dev/null || tail -5 /tmp/chrome.log
wait_for 10 'and so does Chrome' pgrep -u "$student" -x chrome
tell '{"control":{"chrome_only":true}}'
wait_for 40 'it closes when only Chrome is allowed' not pgrep -u "$student" -x 'firefox|firefox-bin'
wait_for 2 'Chrome stays open' pgrep -u "$student" -x chrome
tell '{"control":{"chrome_only":false}}'

# A lockdown test closes everything else. "essay" has unsaved work and won't close.
cat > /tmp/essay.py <<'PY'
import tkinter
window = tkinter.Tk(className='Essay')
window.geometry('400x200+500+300')
window.protocol('WM_DELETE_WINDOW', lambda: None)
window.mainloop()
PY
minimized() { xprop -id "$(xdotool search --class "$1" | tail -1)" WM_STATE | grep -q Iconic; }
pkill -u "$student" -x xterm || true
as_student xterm & as_student xcalc & as_student python3 /tmp/essay.py & sleep 3
wait_for 5 'an app with unsaved work opens' xdotool search --onlyvisible --class Essay
tell '{"control":{"test":{"id":"t1","seconds":600,"allowed_apps":["xcalc"]}}}'
sleep 2; picture test-warning
wait_for 1 'the student gets time to save' pgrep -u "$student" -x xterm
wait_for 20 'then other apps close' not pgrep -u "$student" -x xterm
wait_for 25 'unsaved work is out of sight' minimized Essay
wait_for 2 'and still open' pgrep -u "$student" -f essay.py
xdotool windowmap "$(xdotool search --class Essay | tail -1)" || true
wait_for 5 'also after the student opens it again' minimized Essay
as_student xterm & sleep 1
wait_for 5 'a new app closes at once' not pgrep -u "$student" -x xterm
picture during-test
wait_for 2 'Chrome and the calculator stay open' eval 'pgrep -u "$student" -x chrome && pgrep -u "$student" -x xcalc'
tell '{"control":{"test":null}}'; sleep 2
as_student xterm & sleep 3
wait_for 2 'apps open again after the test' pgrep -u "$student" -x xterm
pkill -u "$student" -x 'chrome|xcalc' || true; pkill -u "$student" -f essay.py || true

kill "$(pgrep -f 'classguard agent' | head -1)"
lock 3
wait_for 10 'the part on the screen comes back after a crash, and locks' covered
unlock; wait_for 5 'and unlocks' not covered
wait_for 100 'app use arrives' is '[.app_use[].entries[]?] | map(select(.id == "xterm" and .seconds > 0)) | length > 0'

sum=$(jq -r '.files["linux-amd64"].sha256' "$newer/release.json") version=$(jq -r .version "$newer/release.json")
signature=$(jq -r '.files["linux-amd64"].signature' "$newer/release.json")
offer() { tell "{\"offer\":{\"version\":\"$version\",\"request\":\"$1\",\"sha256\":\"$sum\",\"signature\":\"$2\"},\"files\":{\"linux-amd64\":\"$3\"}}"; }
offer one "$signature" /bin/true
wait_for 150 'a changed update is refused' is '.check_in.update_error != "" and .check_in.app_version != "'"$version"'"'
offer two "$signature" "$newer/classguard"
wait_for 150 'a signed update installs itself' is ".check_in.app_version == \"$version\" and .check_in.update_error == \"\""
lock 4
wait_for 15 'the new version locks the screen' covered
unlock; wait_for 5 'and unlocks it' not covered
echo "All $passed checks passed."
