#!/bin/bash
# Installs the Linux app that main has now and lets it update itself to the
# signed one in this checkout. Only for CI: it installs a service.
set -euo pipefail
[ "${CI:-}" = true ] || { echo "Only for CI: this changes the computer it runs on."; exit 1; }
cd "$(dirname "$0")/.."
data=backend/src/data/pc-app new=$(realpath ../backend/src/data/pc-app) work=$(mktemp -d)
git fetch -q --depth 1 origin main
git show "FETCH_HEAD:$data/release.json" > "$work/release.json"
git show "FETCH_HEAD:$data/classguard" > "$work/classguard"; chmod 755 "$work/classguard"
of() { jq -r "$1" "$2/release.json"; }
from=$(of .version "$work") to=$(of .version "$new")
if [ "$from" = "$to" ]; then echo "::notice::Version $to is the released one."; exit 0; fi

go build -o "$work/testserver" ./testserver
"$work/testserver" "$(printf 'k%.0s' {1..32})" "$work" & server=$!
trap 'kill $server' EXIT
sleep 1
tell() { curl -fsS http://127.0.0.1:8088/test -d "$1" >/dev/null; }
wait_for_version() {
  for _ in $(seq 150); do
    curl -fsS http://127.0.0.1:8088/test | jq -e ".check_in.app_version == \"$1\" and .check_in.update_error == \"\"" >/dev/null && { echo "ok - version $1 runs"; return; }
    sleep 1
  done
  echo "FAILED: version $1 does not run"; curl -fsS http://127.0.0.1:8088/test; sudo journalctl -u classguard --no-pager | tail -30; exit 1
}
sudo CLASSGUARD_SERVER=http://127.0.0.1:8088 CLASSGUARD_KEY="$(printf 'k%.0s' {1..32})" "$work/classguard" install
wait_for_version "$from"
tell "$(jq -n --arg v "$to" --arg sum "$(of '.files["linux-amd64"].sha256' "$new")" --arg sig "$(of '.files["linux-amd64"].signature' "$new")" --arg f "$new/classguard" \
  '{offer: {version: $v, request: "one", sha256: $sum, signature: $sig}, files: {"linux-amd64": $f}}')"
wait_for_version "$to"
sudo /opt/classguard/classguard uninstall
