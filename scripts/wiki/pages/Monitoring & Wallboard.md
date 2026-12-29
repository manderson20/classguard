# Monitoring & Wallboard

ClassGuard exposes health and activity metrics three ways: a built-in wallboard, a token-gated metrics endpoint, and a Zabbix integration. All are configured from **Integrations ▸ Zabbix** ([[Integrations]]).

## Built-in wallboard

A full-screen operations dashboard at **`/wallboard`**, designed for a wall monitor — no external tooling required.

- **Live tiles** — active RADIUS sessions, auth accepts/rejects, pending devices, NAS online, DNS load, and the TLS/EAP certificate countdown.
- **Per-server hardware** — CPU, memory, and disk for every node, with history graphs.
- **HA state** — VRRP role per node and cluster online count.
- **Rotate mode** — append `?rotate=1` (or use the header button) to cycle Network / DNS / Servers panels every 20 seconds.

**Kiosk access:** the wallboard reads a metrics token, so a TV browser can open it with no login session. Copy the kiosk URL from Integrations ▸ Zabbix ▸ Wallboard.

The primary samples every node's metrics once a minute into a short-retention history table, which feeds the graphs. A node that can't be reached appears as unreachable rather than being dropped.

## Metrics endpoint

`/metrics` returns a JSON snapshot (uptime, RADIUS/DNS counters, device counts, certificate days remaining, replication lag, HA state, and OS resource usage). It is protected by a metrics token set in Integrations; localhost and cluster-internal callers are also trusted.

It also reports **data-growth metrics** — total database size, DNS-log storage size, and the age of the oldest DNS-log entry. The last one doubles as a retention check for the DNS log specifically: it should track at or below the configured retention window, and a value climbing past it means the nightly retention job isn't pruning `dns_logs`. Note these are DNS-log measurements only — the retention job also prunes `browser_history`, but that table's growth and pruning health are not reflected in these metrics. They flow into the generated Zabbix template automatically.

`/metrics/system` returns totals for the whole system instead of one server. It uses the same token and holds counts, ages and on/off values only: no names, devices or visited sites.

## Zabbix integration

### Whole system (start here)

The template **ClassGuard system by HTTP** watches everything from one Zabbix host, with no agent. It needs Zabbix 7.0 or later.

| Covers | Examples |
|---|---|
| Filtering | DNS queries and blocks, different sites blocked, sites on blocklists, sites waiting for review, Dry Run and Passive Mode |
| Students and lessons | students browsing, lessons running, safety alerts not reviewed (counts only) |
| DHCP | leases in use, free and declined addresses, for each subnet |
| Network | RADIUS sign-ins and sessions, devices online, VPN clients, internet, upstream DNS, time servers |
| Servers | online, CPU, memory, disk, who holds the shared address, database copy |
| Upkeep | syncs, backups, storage, certificate, failed updates, security findings |

To set it up:

1. Set a metrics token under **Integrations ▸ Zabbix**, save, and choose **Download system template**.
2. In Zabbix, go to **Data collection ▸ Templates ▸ Import** and choose the file.
3. Create one host with that template and no interfaces. On its **Macros** tab, set `{$CLASSGUARD.TOKEN}` to the token, as secret text. Check that `{$CLASSGUARD.URL}` is an address the Zabbix server can reach. With two servers, use the shared address.
4. Open the host's **Dashboards** under **Monitoring ▸ Hosts**.

It alerts on what is broken, not on ordinary use. Limits such as disk or DHCP pool use are macros you can change. DHCP and backup numbers come from the server that answers, so they stop while a standby server holds the shared address.

### More detail for each server

Two more layers, both optional. With them, some problems alert twice, so turn off the triggers you don't want.

1. **Agent template** — a Zabbix agent 2 on each node covers OS, container, and service state. The agent auto-installs when a Zabbix server address is set.
2. **HTTP-agent template** — a downloadable template that creates one Zabbix host per node **plus** one for the virtual IP, with cluster-level triggers (failover, split-brain, certificate expiry) that a single-host template can't express. HTTP-agent hosts need no host interface — the server polls the URL directly.

**Dashboards:**
- **Zabbix 7.0** — global dashboards can only be created through the API. Use the `create-dashboard.py` script in `infrastructure/zabbix/`.
- **Zabbix 8.0+** — global-dashboard import is supported. Download the ready dashboard file from Integrations ▸ Zabbix (**Download Dashboard**) and import it (import the host template first — objects are matched by name).

## Import tip

When creating HTTP-agent items in Zabbix, leave the "Convert to JSON" preprocessing option **off** — it wraps the response body and breaks the JSONPath that extracts each metric.

---
_[[Home]] · ClassGuard Help Center_
