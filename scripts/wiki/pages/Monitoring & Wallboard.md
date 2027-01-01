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

It also reports **data-growth metrics** — total database size, DNS-log storage size, and the age of the oldest DNS-log entry. The last one doubles as a retention check for the DNS log specifically: it should track at or below the configured retention window, and a value climbing past it means the nightly retention job isn't pruning `dns_logs`. Note these are DNS-log measurements only — the retention job also prunes `browser_history`, but that table's growth and pruning health are not reflected in these metrics. The Zabbix template includes them.

`/metrics/system` returns totals for the whole system instead of one server. It uses the same token and holds counts, ages and on/off values only: no names, devices or visited sites.

## Zabbix integration

The template **ClassGuard system by HTTP** watches everything from one Zabbix host, with no agent. It needs Zabbix 7.0 or later. That includes, for each server, whether Ubuntu's automatic security updates are on and whether a restart has been waiting for over 14 days. System Health in ClassGuard shows the same. It also has totals of how staff use ClassGuard (staff active, classes, ClassPulse, locks, requests and changes), on the host's dashboard page **Use by Staff**. They are counts only, never names, and raise no alarms. Who did what is under **Overview ▸ ClassGuard Usage** in ClassGuard.

| Covers | Examples |
|---|---|
| Filtering | DNS queries and blocks, different sites blocked, sites on blocklists, sites waiting for review, Passive Mode |
| Students and lessons | students browsing, lessons running, safety alerts not reviewed (counts only) |
| DHCP | leases in use, free and declined addresses, for each subnet |
| Network | RADIUS sign-ins and sessions, devices online, VPN clients, internet, upstream DNS, time servers |
| Servers | online, CPU, memory, disk, who holds the shared address, database copy |
| Upkeep | syncs, backups, storage, certificate, failed updates, security findings |

To set it up:

1. Under **Integrations ▸ Zabbix**, choose **Generate** to make a token. **Show** and **Copy** are beside it, for people who can change settings.
2. Choose **Download template**. In Zabbix, go to **Data collection ▸ Templates ▸ Import** and choose the file. The token is not in the file.
3. Create one host with the template **ClassGuard system by HTTP** and no interfaces. One host covers all your ClassGuard servers. If you already have hosts for the shared address and for each server, you can add the template to all of them.
4. On the host's **Macros** tab, add `{$CLASSGUARD.TOKEN}` and paste the token, as secret text. Don't put it on the template, because importing a newer template clears it there. Check that `{$CLASSGUARD.URL}` is the address shown in ClassGuard.
5. Within two minutes, **Integrations ▸ Zabbix** says that Zabbix is connected. The dashboard is under **Monitoring ▸ Hosts ▸ Dashboards**.

If Zabbix shows no data, **Integrations ▸ Zabbix** says whether a request was turned away for a wrong token. In Zabbix, look at the host's item **ClassGuard: system totals (raw)**, which shows the error.

In Passive Mode nothing is blocked, so the dashboard also shows what would have been blocked.

It alerts on what is broken, not on ordinary use. Limits such as disk or DHCP pool use are macros you can change. DHCP and backup numbers come from the server that answers, so they stop while a standby server holds the shared address.

### The template on several hosts

With the template on a host for the shared address and on one for each server, all of them show the numbers, but only one raises the alarms, so you get each alarm once. **Integrations ▸ Zabbix** shows which one.

- ClassGuard prefers a host with "VIP", "shared" or "cluster" in its name, then one that isn't named after a server.
- When that host doesn't ask for 15 minutes, another one takes over. If you remove or turn off that host, a new alarm can therefore be up to 17 minutes late. When it comes back, it raises the alarms again. An alarm that is open stays open on its host until the problem is over, so for a while you can see it on two hosts.
- "No answer for 5 minutes" comes from every host that gets no answer, because ClassGuard can't choose one then.
- On the other hosts, the items for servers, subnets and syncs end in "(copy)", so that graphs don't show them twice.
- Each Zabbix server gets its own full set of alarms. When ClassGuard can't see the address of the Zabbix server, every host raises alarms.

### Alarms for syncs

Every integration that is set up has an error (High) when its sync keeps failing for an hour or hasn't worked for too long. The alarm names the page in ClassGuard that shows the reason. It never holds names of people.

| Alarm | Level |
|---|---|
| Google, Google Classroom, OneRoster, Mosyle, Snipe-IT, Zammad, Infosec IQ or a network controller: sync is failing, or no successful sync for too long | High |
| Many accounts are missing from Google, so nobody was turned off | High |
| Some people or groups were left out of a sync | Warning |
| A blocklist or category list could not be downloaded. The last download stays in use | Warning |

Zammad and Infosec IQ only sync when someone asks, so they are never overdue. An integration that is not set up has no alarms. To turn one off, clear its settings under **Integrations**: the superadmin email for Google, the admin email for Mosyle, the address for Snipe-IT or Zammad, and **Turn off** for Infosec IQ. Delete a network controller or a OneRoster source on its own page.

### Items left from before 0.46.0

Older versions had a file that made one Zabbix host for each server, with the items directly on the host. If you linked the new template to such a host, it has both. The old items have names in lower case, such as "dhcp kea reachable", and no tags. To remove them, go to **Data collection ▸ Hosts** and choose **Items** beside the host. In the filter, set **Inherited** to **No** and **Discovered** to **No**, and choose **Apply**. Check that only such items are listed, select them all and choose **Delete**. Their history and alerts go too. The new items are not touched.

### A screen on the wall

For Zabbix 8.0, ClassGuard also makes a full-screen dashboard, large enough to read from across a room. It shows whether the servers, DNS filter and internet work, the main numbers, and the open problems. DHCP is on it if you have DHCP subnets in ClassGuard, and devices signed in to Wi-Fi if anyone signed in through RADIUS in the last 30 days. Otherwise safety alerts and the web certificate take the place of DHCP. Download it again after you start using either. One spot changes every 10 seconds: DNS queries and students, then CPU, memory and disk for every server. Any number of servers works, and a new one shows up by itself. One that is offline is red and says "Offline"; "No Data" means it is online but sent no numbers in the last 5 minutes. Names and numbers are easy to read with up to 10. With more than 4, each measurement gets the whole spot, so download the dashboard again when you grow past 4. Zabbix does this by going through the dashboard's pages, so leave its slideshow running.

1. Import the newest template first, as above.
2. Under **Integrations ▸ Zabbix ▸ Zabbix wall dashboard**, enter your ClassGuard host's name in Zabbix and choose **Download wall dashboard**.
3. In Zabbix, go to **Dashboards ▸ All dashboards**, choose **Import** and pick the file. If Zabbix says that references to missing objects were ignored, check the host name and import it again.
4. Open **ClassGuard wall**, choose the full-screen button, and press F11. It fits a 1920 × 1080 screen. Only the person who imported it sees it until they share it in Zabbix.

### More detail for each server

This is optional. The Zabbix agent also watches containers and services on each server. Open **Optional: more detail from each server** under **Integrations ▸ Zabbix** and enter your Zabbix server's address, and each ClassGuard server installs the agent. Then follow `infrastructure/zabbix/README.md`. Some problems alert twice with both, so turn off the triggers you don't want.

## Import tip

When creating HTTP-agent items in Zabbix, leave the "Convert to JSON" preprocessing option **off** — it wraps the response body and breaks the JSONPath that extracts each metric.

---
_[[Home]] · ClassGuard Help Center_
