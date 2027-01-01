# Zabbix monitoring for ClassGuard

## Whole system: start here

[`templates/classguard_system_by_http.yaml`](templates/classguard_system_by_http.yaml)
watches all of ClassGuard from one Zabbix host, without an agent: filtering
totals, DHCP leases for each subnet, RADIUS, network devices, every ClassGuard
server, the shared address, syncs, backups, storage and the web certificate. It
has its own dashboard and alerts. Zabbix 7.0 or later; tested on 8.0.1.

1. Set a metrics token under **Integrations ▸ Zabbix** in ClassGuard, and
   download the template there (your address is filled in) or take the file above.
2. In Zabbix: **Data collection ▸ Templates ▸ Import**.
3. Create one host with the template **ClassGuard system by HTTP** and no
   interfaces. Under **Macros** set:
   - `{$CLASSGUARD.TOKEN}`: the metrics token, as secret text.
   - `{$CLASSGUARD.URL}`: such as `https://classguard.example.org`. With two
     servers, use the shared address.
4. The dashboard is under **Monitoring ▸ Hosts ▸ Dashboards** for that host.
   Alert limits are the other macros.

For a screen on the wall, Zabbix 8.0 can import a full-screen dashboard:
download it under **Integrations ▸ Zabbix ▸ Zabbix wall dashboard**, which asks
for the host's name in Zabbix, and import it under **Dashboards**.

Things to know:

- It reads `/metrics/system` once a minute: counts, ages and on/off values only,
  never names or visited sites. DNS totals for 24 hours and storage sizes are
  counted again every 10 minutes.
- What ClassGuard can't tell is left out, and Zabbix keeps the last value. DHCP
  and backup numbers come from the server that answers, and Kea and backups only
  run on the primary, so they stop while a standby holds the shared address.
- CPU, memory and disk are the primary's one-minute samples of each server.
- Zabbix doesn't check the web certificate by default. To have it checked, use
  the domain name in the address and turn on **SSL verify peer** and **host** on
  the item "system totals (raw)".
- The template is generated. Change `backend/src/services/systemMetrics.js`, then
  run `npm run zabbix-template` in `backend/`. A test fails if the file is out of
  date, or if a new feature is neither monitored nor listed as left out.

## More detail for each server

One more layer, which is optional. With it, problems such as a full disk alert
twice, so turn off the triggers you don't want.

The agent template covers what only an agent can see: Docker containers,
FreeRADIUS/keepalived/update-watcher services, EAP certificate expiry and
failed-update markers, plus the per-server `/metrics` endpoint. Template:
[`templates/classguard_node_by_agent2.yaml`](templates/classguard_node_by_agent2.yaml).

Before 0.46.0, ClassGuard also generated per-server hosts and an older wall
dashboard. The system template and the new wall dashboard replace them. Hosts made from them keep working, and you
can delete them once the new host shows data.

## Install

**Automatic (recommended):** set **Zabbix Server Address** in
Integrations ▸ Zabbix. Every cluster node's minutely
[`sync-zabbix-agent.sh`](sync-zabbix-agent.sh) then installs Ubuntu's
`zabbix-agent2`, deploys the UserParameters, grants the groups below, and
points the agent at your server — each node registers under its own node ID.
The setting replicates cluster-wide, so future nodes and fresh installs
(`install.sh` Step 8e) converge with zero manual steps. The managed firewall
opens 10050/tcp **to the configured server only** (reconciled every tick, so
changing the address moves the rule). Clearing the setting stops managing
the agent (it's left installed but untouched) and removes the firewall rule.

**Manual (standalone / official repo):**

```bash
sudo ./install-zabbix-agent2.sh --server <zabbix-server-ip> --hostname <node-name>
```

Installs `zabbix-agent2` from repo.zabbix.com's 6.0 LTS channel (Ubuntu 24.04
ships no zabbix packages; a 6.0 agent works against any 6.0+ server — pass
`--official-repo` for the 7.0 channel only if your server is 7.x), drops
`zabbix_agent2_classguard.conf` into `/etc/zabbix/zabbix_agent2.d/`, and adds
the `zabbix` user to the groups the checks need:

| Group     | Why |
|-----------|-----|
| `adm`     | journald/syslog readability |
| `freerad` | traverse `/etc/freeradius` to read the EAP cert's expiry |

Not `docker`: whoever can use Docker has full control of the server. Instead,
[`write-status.sh`](write-status.sh) runs as root every minute and writes the
containers' state, restarts and memory, and the metrics blob, into files under
`/run/classguard-zabbix` that only root can change. Since 0.73.1, ClassGuard also
takes the group away where an earlier version gave it.

## Zabbix server setup

1. **Import** `templates/classguard_node_by_agent2.yaml`
   (Data collection ▸ Templates ▸ Import — written for the 6.0 schema, which
   6.0 and later accept; tested on 8.0).
2. **One host per node**, named exactly what you passed as `--hostname`, with
   an agent interface pointing at that node's **real IP — never the VIP**.
   The VIP always answers from whichever node is MASTER, so a host pointed at
   it can never show you a failover.
3. Link the template, set `{$CLASSGUARD.VIP}` to your keepalived VIP, then
   enable the *"VRRP role disagrees with actual VIP ownership"* trigger (it
   ships disabled so it can't misfire before the macro is set).
4. Recommended: also link Zabbix's stock **Linux by Zabbix agent** template
   to each host for baseline OS graphs. Zabbix's **Docker by Zabbix agent 2**
   template doesn't work here, because the agent has no access to Docker. Our
   template covers state / memory / OOM / restarts.

## How HA is represented

Each node is monitored separately and reports its **own** role:

- `classguard.metric[vrrp_state]` — `MASTER` / `BACKUP` / `FAULT` from
  keepalived's notify hook. The **active server is the one reporting
  MASTER**; a role change fires the *"VRRP role changed (failover event)"*
  trigger on the node that changed.
- `classguard.vip.held[{$CLASSGUARD.VIP}]` — ground truth from `ip addr`,
  cross-checked against the app's claim by the disagreement trigger.
- `classguard.metric[ha_nodes_online]` vs `ha_nodes_total` — every surviving
  node reports a dead peer (the dead one obviously can't).
- Kea DHCP intentionally only runs on the active node (the standby's DB is a
  read-only replica), so "Kea unreachable" only alerts when the node is
  also VRRP master.

## Known limits

- **Cluster-wide metrics alert per-host.** `radius_*`, `dns_*` and
  `ha_nodes_*` come from replicated tables, so both nodes report identical
  values and their triggers fire on each host that carries the template. If
  the duplicate alert bothers you, disable those triggers on one host and
  rely on the system template, which raises them once.
- **The metrics blob and the container numbers come from files** that
  `write-status.sh` writes every minute. When they are older than 3 minutes, the
  items show no value (`systemctl status classguard-zabbix-status.timer`). If you'd rather poll
  over HTTP directly, use an HTTP agent item against
  `https://<node>/metrics` with the `X-Metrics-Token` header from
  Integrations ▸ Zabbix — the system template polls `/metrics/system` the same way.
- **Agent-down is your dead-node signal.** If a whole node dies, everything
  here goes `nodata` — make sure the stock *Zabbix agent is not available*
  trigger (from the host's agent interface availability) is acted on, plus
  the surviving node's "cluster peer is offline".
- **FreeRADIUS internals aren't scraped.** No `Status-Server`/statistics
  vserver is enabled; coverage is service-state + 1812/udp listening +
  ClassGuard's own auth log rates, which has been enough to catch every
  failure mode seen so far (the app logs a row for every auth decision).
- **`systemd.unit.info` needs agent2's systemd plugin** (built into the
  packaged agent). If those items show *unsupported*, check
  `zabbix_agent2 -t 'systemd.unit.info["freeradius.service",ActiveState]'`
  on the node.
