#!/bin/bash
# Tells ClassGuard whether Ubuntu installs its security updates by itself on this
# server, and whether a restart is waiting. It only reads, and changes nothing.
#
# Runs every minute from the update watcher, and reports once an hour. System
# Health shows the answer.
set -uo pipefail

API="${CLASSGUARD_API:-http://localhost:3001}"
STAMP="${CLASSGUARD_STATE_DIR:-/var/lib/classguard}/os-updates-reported"
ROOT="${OS_ROOT:-}" # only for test.sh

[ -z "$(find "$STAMP" -mmin -59 2>/dev/null)" ] || exit 0

SYSTEM=$(. "$ROOT/etc/os-release" 2>/dev/null && echo "${PRETTY_NAME:-}") || SYSTEM=""
changed() { stat -c %Y "$1" 2>/dev/null || echo 0; }

ON=null RESTARTS=false LAST_RUN=0 WAITING=null
if command -v apt-config >/dev/null 2>&1; then
  CONFIG=$(apt-config dump 2>/dev/null)
  value() { sed -n "s/^$1 \"\(.*\)\";\$/\1/p" <<<"$CONFIG" | tail -1; }
  often() { case "$1" in ''|0) return 1 ;; *) return 0 ;; esac; } # "1", "7", "always"
  ON=false
  if dpkg-query -W -f '${Status}' unattended-upgrades 2>/dev/null | grep -q 'ok installed' \
    && often "$(value APT::Periodic::Update-Package-Lists)" \
    && often "$(value APT::Periodic::Unattended-Upgrade)" \
    && [ "$(value APT::Periodic::Enable)" != 0 ] \
    && grep -Eqi '^Unattended-Upgrade::(Allowed-Origins|Origins-Pattern)::.*security' <<<"$CONFIG" \
    && systemctl is-active --quiet apt-daily.timer && systemctl is-active --quiet apt-daily-upgrade.timer; then
    ON=true
  fi
  [ "$(value Unattended-Upgrade::Automatic-Reboot)" = true ] && RESTARTS=true
  LAST_RUN=$(changed "$ROOT/var/lib/apt/periodic/unattended-upgrades-stamp")
  # -s only works out what would be installed.
  if PLAN=$(nice apt-get -s -o Debug::NoLocking=true upgrade 2>/dev/null); then
    WAITING=$(grep -Eci '^Inst .*security' <<<"$PLAN")
  fi
fi
RESTART=$(changed "$ROOT/var/run/reboot-required")

jq -n --arg system "$SYSTEM" --argjson on "$ON" --argjson restarts "$RESTARTS" --argjson last "$LAST_RUN" \
  --argjson waiting "${WAITING:-null}" --argjson restart "$RESTART" \
  '{system: $system, on: $on, restarts: $restarts, last_run: $last, waiting: $waiting, restart_since: $restart}' \
  | curl -sf -m 10 -X POST "$API/api/v1/ha/os-updates" -H 'Content-Type: application/json' -d @- >/dev/null \
  && mkdir -p "$(dirname "$STAMP")" && touch "$STAMP"
