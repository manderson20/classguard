#!/bin/bash
# Tries sync-db-access.sh with a real Docker port and two pretend computers on
# the network. Needs root, Docker and ip; only for throwaway machines.
set -euo pipefail
cd "$(dirname "$0")"
trap 'docker rm -f fw-db >/dev/null 2>&1; for n in peer other; do ip netns del fw-$n 2>/dev/null; done; iptables -D DOCKER-USER -p tcp -m conntrack --ctstate NEW --ctdir ORIGINAL --ctorigdstport 5432 -j CLASSGUARD-DB 2>/dev/null; iptables -F CLASSGUARD-DB 2>/dev/null; iptables -X CLASSGUARD-DB 2>/dev/null; true' EXIT
IMAGE=${IMAGE:-timescale/timescaledb:latest-pg15}
n=0
for name in peer other; do
  n=$((n + 1))
  ip netns add fw-$name
  ip link add fw-$name type veth peer name eth0 netns fw-$name
  ip addr add 10.99.$n.1/24 dev fw-$name; ip link set fw-$name up
  ip -n fw-$name addr add 10.99.$n.2/24 dev eth0; ip -n fw-$name link set eth0 up; ip -n fw-$name route add default via 10.99.$n.1
done
docker run -d --name fw-db -e POSTGRES_PASSWORD=x -p 0.0.0.0:5432:5432 "$IMAGE" >/dev/null
for _ in $(seq 60); do docker exec fw-db pg_isready -q -h 127.0.0.1 && break; sleep 1; done

reach() { ip netns exec "fw-$1" timeout 2 bash -c "exec 3<>/dev/tcp/10.99.$2.1/5432" 2>/dev/null && echo yes || echo no; }
both()  { echo "$(reach peer 1) $(reach other 2)"; }
equal() { [ "$2" = "$3" ] && echo "ok      $1" || { echo "NOT OK  $1: $2, expected $3"; exit 1; }; }
sync()  { printf '%s' "$1" | bash ./sync-db-access.sh; }

equal "open to everyone before" "$(both)" "yes yes"
sync '{"role":"primary"}';                         equal "an older API changes nothing" "$(both)" "yes yes"
sync '{"cluster_hosts":["10.99.1.2"]}';            equal "only the other server" "$(both)" "yes no"
ip netns exec fw-peer bash -c 'exec 3<>/dev/tcp/10.99.1.1/5432; sleep 4; printf "\0\0\0\x08\x04\xd2\x16\x2f" >&3; head -c1 <&3' > /tmp/fw-open & sleep 1
sync '{"cluster_hosts":["10.99.2.2","10.99.1.2"]}'; equal "a server that joins" "$(both)" "yes yes"
sync '{"cluster_hosts":["10.99.2.2"]}';            equal "a server that left" "$(both)" "no yes"
wait $!; equal "an open connection stays" "$(wc -c < /tmp/fw-open | tr -d ' ')" 1
sync '{"cluster_hosts":["10.99.2.2","nowhere.invalid"]}'; equal "a name without an address changes nothing" "$(both)" "no yes"
sync '{"cluster_hosts":null}';                       equal "servers that share an address change nothing" "$(both)" "no yes"
sync 'not json';                                   equal "no answer changes nothing" "$(both)" "no yes"
sync '{"cluster_hosts":[]}';                       equal "a single server" "$(both)" "no no"
equal "programs on this server" "$(timeout 2 bash -c 'exec 3<>/dev/tcp/10.99.1.1/5432' && echo yes)" yes
equal "containers on this server" "$(docker run --rm "$IMAGE" pg_isready -q -t 3 -h 10.99.1.1 && echo yes)" yes
equal "added once" "$(sync '{"cluster_hosts":[]}'; iptables -S DOCKER-USER | grep -c CLASSGUARD-DB)" 1
