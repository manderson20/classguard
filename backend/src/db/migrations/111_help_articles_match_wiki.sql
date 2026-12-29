-- Brings the shipped help articles up to date, so that a fresh database holds
-- exactly what the public wiki shows. The wiki is generated from these on every
-- release (.github/workflows/release.yml).
--
-- Some articles had only ever been improved on one server and copied to the wiki
-- from there. As in migration 107, an article is only updated while it still has
-- a text ClassGuard shipped (compared by md5), so a school's own edits are kept.

UPDATE kb_articles SET content_version = '0.17.11', updated_at = NOW(), content =
  $kb$URL-based domain blocklists (e.g. Steven Black hosts, OISD) — large third-party lists of known-bad domains (ads, malware, adult-content aggregators) refreshed on a schedule, layered on top of your own Categories and Policies rules.

**Formats.** Pick the list's format when adding a source (it can be changed later):
- **Plain domain list** — one domain per line.
- **Hosts file** — `0.0.0.0 example.com`.
- **Dnsmasq** — `address=/example.com/`.
- **URL patterns** — entries such as `*.example.com/` or full URLs. DNS filtering works on whole hostnames, so entries limited to a specific path are skipped rather than blocking the entire site.

Domains are de-duplicated when a list is imported, so the domain count shown matches what is actually enforced.

These exist for bulk coverage you don't want to maintain by hand; for anything specific to your district, use Categories or a per-policy exception instead.$kb$
WHERE slug = 'blocklists' AND md5(content) IN ('0071d46fb4784e03f16b05aaa47ca7ad');

UPDATE kb_articles SET content_version = '0.17.0', updated_at = NOW(), content =
  $kb$Encrypted export and import of the full system configuration, for migrating to new hardware or recovering from a lost server.

**Manual export** downloads an encrypted `.cgbk` file protected by a passphrase you choose. There is no way to recover the file without that passphrase.

**Scheduled backups** (superadmin-only) run automatically on the primary server — daily or weekly at a configured time — and old files are pruned to a configurable keep-N retention. Set the encryption passphrase and schedule in the Scheduled Backups section; the file table lets you download or delete stored backups, and **Back Up Now** creates one on demand. Scheduled files always include the server identity keys, so a restore from one is complete — and for the same reason, access to them is superadmin-only. Backups are stored on the server itself: download copies somewhere safe regularly, since a backup that only exists on the machine it's meant to rebuild won't survive losing that machine.

Restore is **fresh-server-only by design** — it's meant for standing up a replacement server, not for merging or rolling back state on a server that's already running and actively in use.$kb$
WHERE slug = 'backup-restore' AND md5(content) IN ('a02f15f6e80b4ed889bf1e7c41a3a675');

UPDATE kb_articles SET content_version = '0.17.12', updated_at = NOW(), content =
  $kb$Your classes and live class sessions: start a class, see what students are browsing, restrict or lock their browsers, and review past sessions.

**My Classes.** One card per class, with a **Lesson active** badge while it's running. Rosters are normally filled by **Roster Sync**, not built by hand. If you see **No classes assigned yet**, ask your administrator.

**A class's page.**
- **Roster** — each student, the site they're on right now, and **Restrict** / **Release** for **Penalty Box**. Restricted students show **Restricted**.
- **Class History** — past sessions. Click one to see every student's browsing during it, and a **Blocked** entry to see why.
- **Auto-start lessons from the bell schedule** — only offered when the class has a period assigned. A **Monitor only** session then starts by itself when that period begins (unless one is already running) and ends by itself when the period ends. You can switch it to **Focus** during class.

**Starting a class.** Click **▶ Start Class**, optionally name the session, and pick a mode:
- **Monitor only** — students keep their normal school filtering; you just watch.
- **Focus** — students can reach only the websites you list; anything else shows **Website Not Allowed During Lesson**. An empty list blocks all browsing. Use **Quick add**, one of **My scenes** (saved lists from **My Filters**), or **Save this site list as a scene for reuse**.

**During class.** The **Monitoring** / **Focus** button changes mode or sites instantly. Each student's card shows their current site (or **Blocked:** and the reason), with **Lock** / **Unlock**, **Open Tab**, **Open URL…**, **Close Tab**, **Full Screen**, **History** (this session only) and **Test URL** (would this site be blocked for this student?). Tick cards' checkboxes to select students for:
- **Chat** — one student opens a private chat; several offers **Message each privately** or **Start group discussion**. Attach files (up to 25 MB) with 📎; students reply from their browser.
- **Lockdown Test** — lock the selected students to one page, optionally for a number of minutes. Their cards show **Locked test**, escape attempts, and **End**. See **Lockdown Tests**.

The toolbar also has **Launch Lesson** (a published ClassPulse lesson), **Pick Student** (random, no repeats until everyone's had a turn), **Share Screen** (shows your screen in a small panel on students' pages) and **End Class**. Raised hands appear in a yellow banner — click a name to open that student's Live View.

**Show Screens** (a toggle, remembered per browser) adds a live thumbnail of each student's screen to their card, refreshed every few seconds. Click a thumbnail (or **Full Screen**) to open the enlarged **Live View**, refreshed about every 1.5 seconds, with **Lock**, **Unlock**, **Close Current Tab**, **Open URL** and **Message** controls, the student's **open tabs** (each can be closed individually), and their browsing history for the current class. Opening a student's screen is recorded in **Device View Audit**.

**Ending class.** **End Class** lifts Focus restrictions and unlocks locked screens. It doesn't release **Penalty Box** or end a **Lockdown Test** — end those separately. Classes you start run until you click **End Class**; auto-started ones also end at the end of their period.

**Good to know.**
- Activity, screens and controls need the student's device online with the ClassGuard extension. The **online** count only includes students who've browsed since you opened the page.
- A student in **Penalty Box** stays restricted during a **Focus** class; they don't get the class's allowed sites.
- A card's **Lock** / **Unlock** shows the student's real lock state, even after you reload the page.$kb$
WHERE slug = 'my-classes' AND md5(content) IN ('9c961778cfa413e5e6fb9d7949053c66');

UPDATE kb_articles SET content_version = '0.17.12', updated_at = NOW(), content =
  $kb$Penalty Box blocks a student's web browsing until someone releases them. It's a behavioral step, separate from the test lock in **Lockdown Tests**.

**What the student experiences.**
- Every website is blocked. The student sees a page titled **Your Internet Access Is Restricted** that tells them to see their teacher.
- Google sign-in pages still work, so the student can still sign in to their account.
- The ClassGuard browser extension shows the student's status as **Restricted**.

**Restricting a student.**
- Open a class from **My Classes**, or go to the live class view, and click **Restrict** next to the student. It takes effect within moments. You can only restrict students in your own classes.
- There's no timer and no reason to fill in. The student stays restricted, across class periods and days, until someone releases them.

**Releasing a student.**
- Click **Release** next to the student on the class page or live class view (restricted students show **Restricted**), or on the **Penalty Box** page. Their normal filtering comes back right away.

**What the page shows.**
- Every student who is currently restricted, with how long ago they were restricted and by whom. The list refreshes every 30 seconds.
- **Allow site…** asks an admin to let the student reach one site while they're restricted. Enter a **Domain or URL** (a full web address is reduced to its site) and an optional **Reason**, then click **Submit request**. It appears in the admins' **Unblock Requests** queue tagged **Penalty Box**; once an admin approves it, the student can reach that site until they're released. A later restriction starts without it. Only one request per site can be waiting for a given student.

**Who can see whom.**
- Teachers see restricted students who are enrolled in any of their classes, including students another teacher or an admin restricted. Teachers can release those students.
- Admins can see and release every restricted student.

**Tests and class sessions.**
- A **Lockdown Tests** test lock takes priority over the Penalty Box. During the test the student can reach the test page. When the test ends, the Penalty Box restriction applies again.
- The Penalty Box takes priority over a class in **Focus** mode: a restricted student stays restricted during Focus classes too, and can't reach the class's allowed sites unless an admin approved them through **Allow site…**.$kb$
WHERE slug = 'penalty-box' AND md5(content) IN ('364ac4d043cea22798a06914da5c0414');

UPDATE kb_articles SET content_version = '0.17.11', updated_at = NOW(), content =
  $kb$Locks selected students to a single test page — typically a Google Form — for the duration of a test, so they can't browse anywhere else.

**Starting a test.** On the **Active Lesson** page, select the students (or none for the whole class), click **Lockdown Test**, paste the test URL and optionally set a duration in minutes. Each student's device is pinned to that page: other tabs and windows are closed, new ones are closed as they open, and only the test page (plus the Google resources it needs) loads.

**What the teacher sees.** Every escape attempt — a new tab or window, switching tabs, closing the test tab, or switching to another app — is corrected where possible and logged live on the student's card, with a running count.

**Ending a test.** A lockdown ends when the teacher clicks **End** on the student's card, when its duration runs out, or from the district-wide **Lockdown Tests** page (active tests with time remaining and an **End Lockdown** button), which is also where to release a student if a lockdown needs to end early.

**Reliability.**
- If a device is offline when the time runs out, it releases the lock by itself at the end time and returns to normal filtering, rather than waiting to reconnect.
- If a Chromebook's lid is closed mid-test, the lock's protections resume when it wakes.

**Limits.** This is a *soft* lock enforced by the ClassGuard browser extension: it controls the browser, but it can't stop a student switching to another application — that is detected and reported instead. It applies to devices running the ClassGuard extension.

Independent of **Penalty Box** — this is a deliberate, time-boxed restriction for an assessment, not a disciplinary action.$kb$
WHERE slug = 'lockdown-tests' AND md5(content) IN ('d6957fadb2941b3f3e6aa67780b7deb0');

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version)
SELECT 'my-filters', 'My Filters', 'Classroom',
  $kb$**My Filters** is where you save lists of allowed websites for **Focus** mode. You build a list once and can use it in any class you teach.

**What a filter is.**
- A filter is a name plus a list of allowed websites. When a class is in Focus mode, students can reach only the sites on the list.
- Your filters are private. Other teachers and admins can't see them.

**Creating and editing.**
- Click **+ New Filter**, type a **Filter name**, and list sites under **Allowed websites**, one domain per line (for example, `desmos.com`). The **Quick add** buttons add common sites.
- If you paste a full web address, only the domain is kept, so a filter can't allow just one page. A domain also covers its subdomains (`khanacademy.org` allows `www.khanacademy.org`).
- If a line isn't a valid domain, the filter doesn't save and the error names that line.
- Use **Edit** or **Delete** on a filter's card to change it.

**Using a filter in class.**
- When you **Start Class**, choose **Focus**. Your filters appear under **My scenes**. Click one to copy its sites into **Allowed websites**, where you can still edit them before you click **▶ Start Class**.
- During class, click the **Focus** or **Monitoring** button on the live-class toolbar. Choose **Focus**, pick a filter, and click **Apply**. The change reaches students right away.
- To save the sites you've typed as a new filter, click **Save this site list as a scene for reuse**. (The class window calls filters "scenes".)
- **Monitor only** classes don't use filters. Students keep their normal school filtering.

**Good to know.**
- When you apply a filter, its sites are copied into the class. Editing or deleting the filter later doesn't change a class that's already running.
- The **✕** on a scene in the class window deletes that filter from My Filters too.
- A filter's sites are allowed only while the class is running. After you **End Class**, students go back to their normal filtering.
- Each filter needs at least one site and a name you haven't already used. You can have up to 100 filters, with up to 200 sites in each.$kb$,
  ARRAY['/filters'], '0.17.11'
WHERE NOT EXISTS (SELECT 1 FROM kb_articles WHERE slug = 'my-filters' OR title = 'My Filters');

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version)
SELECT 'phone-directory', 'Phone Directory', 'Classroom',
  $kb$A searchable list of staff phone extensions, so you can look up a colleague, classroom or office without leaving ClassGuard.

**Searching.** Type at least two characters in the search box. Results match on **name**, **extension** or **building** (room numbers are shown but can't be searched). Up to 25 matches are listed, sorted by building and then name — if you don't see who you want, make the search more specific.

**Each result** shows the name, the building and room, and the extension.
- Clicking an extension (e.g. **ext. 1234**) hands the number to your device's calling app, if one is set up. Otherwise, just dial it from your desk phone.

**Export CSV** downloads the whole directory as **Phone Directory.csv**, with Name, Extension, Building and Room columns.

**Where the data comes from.** The directory is maintained by IT in **Phone System**. Only phones marked to appear in the directory are listed, so paging speakers and similar devices are usually left out. Entries can't be changed from this page — ask IT to fix a wrong name, room or extension.

**Who can see it.** All staff accounts: teachers, and administrators (under the **Teacher** view of the sidebar). It shows only directory details, never device or network information.$kb$,
  ARRAY['/phone-directory'], '0.17.11'
WHERE NOT EXISTS (SELECT 1 FROM kb_articles WHERE slug = 'phone-directory' OR title = 'Phone Directory');

UPDATE kb_articles SET content_version = '0.20.0', updated_at = NOW(), content =
  $kb$Multi-server cluster management — node list, VRRP role (MASTER/BACKUP), the shared floating IP, and database replication lag. To install a new ClassGuard version, see **System Updates**.

**Filtering on every node.** Each node answers DNS from its own local cache, and every node, standby included, keeps that cache filled — shortly after it starts and every 10 minutes afterwards:
- **Website categories** and **local DNS records** are rebuilt from the node's replicated database, so they match the primary.
- **Blocklists** are downloaded by each node from their sources: a missing list is fetched at startup, and all lists refresh on the regular blocklist schedule. A standby's copy can briefly lag the primary's after a list changes, and refreshing it needs internet access to the list sources.

Failover uses `nopreempt`: once a backup node takes MASTER during a failover, a returning primary does **not** automatically reclaim the role just because it has a higher priority. Reclaiming MASTER requires an uncontested election window, not merely being back online — this was the cause of a real ~15-minute VIP role-flip incident, not a bug.$kb$
WHERE slug = 'ha-cluster' AND md5(content) IN ('8050bc28260d03d8792e24b3a8602ac7', '61d6cceaa15d1cb571de72b2e9fd99dd');

UPDATE kb_articles SET content_version = '0.21.0', updated_at = NOW(), content =
  $kb$FreeRADIUS integration for WiFi authentication and network access control — which device or user is allowed onto which VLAN/SSID, independent of content filtering itself.

Participates in the same HA failover as the rest of the stack — a VRRP role change moves RADIUS service along with everything else.

**Sessions** lists the devices connected right now. **Disconnect** tells the network equipment to drop a device, and the session is only marked ended once that's confirmed. The device can sign in again; to keep it off the network, block it.

- UniFi Wi-Fi devices are disconnected through the UniFi controller, so its account under **Integrations** needs Full Management of the Network app.
- Other equipment needs RADIUS disconnect turned on (also called CoA or dynamic authorization), with this server allowed to send it. If it doesn't use port 3799, change the **Disconnect port** of its NAS client.
- If the equipment refuses or doesn't answer, the page says why. **Remove from list anyway** clears a leftover session without disconnecting anything.$kb$
WHERE slug = 'radius' AND md5(content) IN ('5e7ef9f8b4380d4b6c4d9f1f46960c8f');

UPDATE kb_articles SET content_version = '0.24.0', updated_at = NOW(), content =
  $kb$The landing page after logging in as an admin.

- **System status** — live backend health, which node you're on, and its version. Auto-refreshes every 60 seconds.
- **DNS stats** — total/allowed/blocked queries for the last 24 hours, plus a trend chart.

**The menu.** Click a category on the left, such as **Policies & Safety**, **DNS & Network** or **Device Fleet**, to open its pages in a panel beside it. The icon to the right of the **Live** status switches between this and one full list, and each browser remembers the choice.

If System ever shows anything other than green "All systems operational," check **System Health** and **HA Cluster** before assuming the worst — that banner has had at least one real bug where it showed red while everything was actually fine (a routing gap meant the browser's health check never reached the backend over HTTPS).$kb$
WHERE slug = 'dashboard' AND md5(content) IN ('8400a5733c614fa2be34bfae420cdf8a');

-- Reviewed for v0.17.0 without a change to the text.
UPDATE kb_articles SET content_version = '0.17.0'
WHERE slug IN ('dns-logs', 'browser-history') AND content_version = '0.13.1';
