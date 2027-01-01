#!/bin/bash
# Runs sync-zabbix-agent.sh with the real agent, as on a server that an earlier
# version set up: the agent loses its access to Docker and still gets every number.
# Needs root, systemd and Docker; only for throwaway machines.
set -euo pipefail
cd "$(dirname "$0")"
[ ! -e /opt/classguard ] || { echo "ClassGuard is installed here"; exit 1; }
API=""
trap 'docker rm -f classguard-api classguard-dead >/dev/null 2>&1; [ -z "$API" ] || kill "$API"; true' EXIT
IMAGE=${IMAGE:-alpine:3}
equal() { [ "$2" = "$3" ] && echo "ok      $1" || { echo "NOT OK  $1: $2, expected $3"; exit 1; }; }
# As the agent would answer, with its own rights.
ask() { runuser -u zabbix -- zabbix_agent2 -t "$1" 2>/dev/null | sed -n 's/^.*\[s|\(.*\)\]$/\1/p'; }

mkdir -p /tmp/zabbix-api/metrics
echo '{"enabled":true,"server":"192.0.2.10","hostname":"server1"}' > /tmp/zabbix-api/metrics/zabbix-sync
python3 -m http.server 3001 --bind 127.0.0.1 --directory /tmp/zabbix-api >/dev/null 2>&1 & API=$!
docker run -d --name classguard-api -e DB_PASSWORD=not-for-zabbix "$IMAGE" sh -c \
  'printf "#!/bin/sh\necho \x27{\"app_version\":\"1.2.3\"}\x27\n" > /usr/local/bin/wget; chmod +x /usr/local/bin/wget; exec sleep 900' >/dev/null
docker run --name classguard-dead "$IMAGE" true
sleep 2

bash ./sync-zabbix-agent.sh
equal "the agent runs" "$(systemctl is-active zabbix-agent2)" active
echo '# an older version' > /etc/zabbix/zabbix_agent2.d/classguard.conf
usermod -aG docker zabbix
kill "$API"; API="" # also while the API is down
bash ./sync-zabbix-agent.sh

equal "no access to Docker" "$(id -nG zabbix | grep -cw docker || true)" 0
equal "not even by asking" "$(runuser -u zabbix -- docker ps >/dev/null 2>&1 && echo yes || echo no)" no
equal "the agent runs again" "$(systemctl is-active zabbix-agent2)" active
equal "the timer runs" "$(systemctl is-active classguard-zabbix-status.timer)" active
equal "finds the containers" "$(ask 'docker.containers.discovery[true]' | jq -c '[.[]["{#NAME}"]] | map(select(startswith("/classguard")))')" '["/classguard-api","/classguard-dead"]'
equal "one that runs" "$(ask 'docker.container_info["/classguard-api",full]' | jq -c '[.State.Running, .State.OOMKilled, .RestartCount]')" '[true,false,0]'
equal "one that stopped" "$(ask 'docker.container_info["/classguard-dead",full]' | jq -c .State.Running)" false
equal "memory" "$(ask 'docker.container_stats["/classguard-api"]' | jq '.memory_stats.usage > 0')" true
equal "the API's numbers" "$(ask classguard.api.metrics | jq -r .app_version)" 1.2.3
equal "no passwords" "$(grep -c not-for-zabbix /run/classguard-zabbix/*.json | grep -vc ':0$' || true)" 0
equal "the agent can't change them" "$(runuser -u zabbix -- sh -c 'echo x > /run/classguard-zabbix/metrics.json' 2>/dev/null && echo yes || echo no)" no
systemctl stop classguard-zabbix-status.timer
touch -d '10 minutes ago' /run/classguard-zabbix/*.json
equal "nothing instead of old numbers" "$(ask classguard.api.metrics)$(ask 'docker.containers.discovery[true]')" ""
