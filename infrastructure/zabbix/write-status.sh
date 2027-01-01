#!/bin/bash
# Writes what Docker knows about ClassGuard's containers, and the API's numbers,
# into files that the Zabbix agent reads. So the agent needs no access to Docker,
# which would give it full control of this server.
#
#   write-status.sh install   a systemd timer that runs this every minute
#   write-status.sh           writes the files once
set -uo pipefail
umask 027

DIR="${CLASSGUARD_ZABBIX_DIR:-/run/classguard-zabbix}"
UNITS=/etc/systemd/system
SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/write-status.sh"

if [ "${1:-}" = install ]; then
  # Its own timer, because the update watcher is busy for minutes during an update.
  SERVICE="[Unit]
Description=ClassGuard container status for the Zabbix agent

[Service]
Type=oneshot
ExecStart=/bin/bash $SELF"
  TIMER="[Unit]
Description=ClassGuard container status for the Zabbix agent, every minute

[Timer]
OnBootSec=30s
OnUnitActiveSec=60s
AccuracySec=5s

[Install]
WantedBy=timers.target"
  if [ "$(cat "$UNITS/classguard-zabbix-status.service" 2>/dev/null)" != "$SERVICE" ] \
    || [ "$(cat "$UNITS/classguard-zabbix-status.timer" 2>/dev/null)" != "$TIMER" ]; then
    (umask 022; echo "$SERVICE" > "$UNITS/classguard-zabbix-status.service"; echo "$TIMER" > "$UNITS/classguard-zabbix-status.timer")
    systemctl daemon-reload
  fi
  systemctl is-active --quiet classguard-zabbix-status.timer || systemctl enable --now classguard-zabbix-status.timer >/dev/null 2>&1
fi

mkdir -p "$DIR" && chgrp zabbix "$DIR" && chmod 750 "$DIR" || exit 1

# save NAME: what comes in replaces the file at once, but only if it is JSON.
save() {
  local new
  new=$(mktemp "$DIR/.new.XXXXXX") || return 1
  if jq -ce . > "$new" 2>/dev/null; then
    chgrp zabbix "$new" && chmod 640 "$new" && mv -f "$new" "$DIR/$1"
  else
    rm -f "$new"
  fi
}

# Only these fields. The whole answer holds the containers' passwords.
CONTAINERS=$(docker ps -aq 2>/dev/null) && {
  # shellcheck disable=SC2086
  { [ -z "$CONTAINERS" ] && echo '[]' || docker inspect $CONTAINERS 2>/dev/null; } \
    | jq -c '.[] | {Id, Name, State: {Running: .State.Running, OOMKilled: .State.OOMKilled}, RestartCount}' \
    | while read -r container; do
        id=$(jq -r .Id <<<"$container")
        memory=$(cat "/sys/fs/cgroup/system.slice/docker-$id.scope/memory.current" "/sys/fs/cgroup/docker/$id/memory.current" \
          "/sys/fs/cgroup/memory/docker/$id/memory.usage_in_bytes" 2>/dev/null | head -1)
        jq -c --argjson memory "${memory:-null}" \
          '{key: .Name, value: {State, RestartCount, memory_stats: (if $memory then {usage: $memory} else {} end)}}' <<<"$container"
      done | jq -s from_entries | save containers.json
}

# Inside the container, because the API answers without a token only there.
docker exec classguard-api wget -qO- -T 10 http://localhost:3001/metrics 2>/dev/null | save metrics.json
exit 0
