#!/bin/bash
# Lets only the other ClassGuard servers reach this server's database (5432).
#
# Docker sends a published port straight to the container, so ufw never sees it,
# and the whole network could try passwords. Docker leaves the DOCKER-USER chain
# for rules like these. Containers and programs on this server aren't affected,
# and open connections stay open.
#
# Reads the answer of GET /ha/firewall-rules, and runs every minute from
# sync-ufw.sh. If anything is unclear, such as a server whose name can't be looked
# up, the rules stay as they are: a cluster that can't copy its database is worse.
set -uo pipefail

CHAIN=CLASSGUARD-DB
MATCH=(-p tcp -m conntrack --ctstate NEW --ctdir ORIGINAL --ctorigdstport 5432 -j "$CHAIN")

command -v iptables-restore >/dev/null && iptables -w 5 -n -L DOCKER-USER >/dev/null 2>&1 || exit 0
# Fails for an API from before this was added, and for anything that isn't an answer.
HOSTS=$(jq -r 'if (.cluster_hosts | type) == "array" then .cluster_hosts[] else error("no list") end' 2>/dev/null) || exit 0

RULES=""
while IFS= read -r host; do
  [ -z "$host" ] && continue
  ip=$(getent ahostsv4 "$host" 2>/dev/null | awk '{print $1; exit}')
  if [ -z "$ip" ]; then
    logger "ClassGuard firewall-sync: no address for $host, so access to the database stays as it is"
    exit 0
  fi
  RULES+="-A $CHAIN -s $ip/32 -j RETURN"$'\n'
done <<< "$(printf '%s\n' "$HOSTS" | sort -u)"

# Written in one step, and only when something changed.
WANTED="-A $CHAIN -i docker0 -j RETURN"$'\n'"-A $CHAIN -i br-+ -j RETURN"$'\n'"${RULES}-A $CHAIN -j DROP"
NOW=$(iptables -w 5 -S "$CHAIN" 2>/dev/null | grep '^-A')
if [ "$NOW" != "$WANTED" ]; then
  printf '*filter\n:%s - [0:0]\n%s\nCOMMIT\n' "$CHAIN" "$WANTED" | iptables-restore -w 5 --noflush || exit 0
  logger "ClassGuard firewall-sync: the database is open to $(printf '%s' "$RULES" | grep -c .) other server(s)"
fi
# Docker empties DOCKER-USER only when it is removed, but a restart can reorder it.
iptables -w 5 -C DOCKER-USER "${MATCH[@]}" 2>/dev/null || iptables -w 5 -I DOCKER-USER "${MATCH[@]}"
