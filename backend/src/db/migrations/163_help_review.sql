-- Help Center review (v0.42.2): every article was compared with how ClassGuard
-- works today. This rewrites the ones that were out of date, adds the missing
-- ones, and moves the Device Fleet pages into a category named like their menu.
--
-- The menu now spells out "Network Infrastructure", "DNS Statistics" and "High
-- Availability", so the articles use the same names.
--
-- An article changes only while it still has the text ClassGuard shipped
-- (compared by md5), so a school's own edits are kept.

UPDATE kb_articles SET title = 'Network Infrastructure' WHERE slug = 'network-infra' AND title = 'Network Infra';
UPDATE kb_articles SET title = 'DNS Statistics'         WHERE slug = 'dns-stats'     AND title = 'DNS Stats';
UPDATE kb_articles SET title = 'High Availability'      WHERE slug = 'ha-cluster'    AND title = 'HA Cluster';

-- Only the name changes here. The two texts are before and after migration
-- 162_help_auto_reload.
UPDATE kb_articles SET updated_at = NOW(), content = replace(content, 'HA Cluster', 'High Availability')
WHERE slug = 'system-updates'
  AND md5(content) IN ('40fab46429189599da34071ef9679100', '704ccee8ea3337911e2fb9fc9b26ad9f');

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Uses an AI service to say what kind of website a domain is, such as educational or time-wasting. It's optional. **Site Review** and the risk scores under **Screenshots** work without it.

- **Classifications:** enter a website under **Classify a domain**. The answer is saved, and the list shows everything classified so far.
- **Global Allowlist:** websites that always open on the school network, whatever a policy, lesson or Penalty Box says. Use it only for sites that must never be blocked. Bookmarks you manage in Google Admin are added by themselves.
- **AI Settings:** choose **Claude**, **OpenAI** (or a compatible service) or **Ollama**, which runs on your own computer, and enter its key or address.

**What leaves your server.** To classify a website, only its domain name is sent to the AI provider you choose. If that provider is **Claude** or **OpenAI**, ClassGuard also sends it the student screenshots taken because of a flagged keyword or a blocked page, for a second opinion. Those can show a student's name and what was on their screen. **Ollama** never receives screenshots.$kb$
WHERE slug = 'ai-classifier' AND md5(content) = '5435a704bde44c3718dd83390d796e12';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$The times of your class periods.

**What uses it**
- **Auto-start lessons:** a class can start and end by itself with its period. Turn it on from the class's page.
- **Device activity** under **Staff Analytics**.

Policies don't follow the bell schedule. They work the same all day.

**Setting it up**
1. Select a schedule, or click **+ New Schedule** if some students follow different times.
2. Add each period with its start, end and days. The **Period label** has to match the period in your roster exactly, such as "3".
3. If you have more than one schedule, assign students by grade level or by Google OU (organizational unit). You use one or the other, not both.

Students who don't match any assignment follow the default schedule. You can't delete the default one. Set another as default first.

**Check the time zone.** Lessons start by the server's clock, which is UTC (Coordinated Universal Time) unless your server is set up differently. Try it with one class before you rely on it.$kb$
WHERE slug = 'bell-schedule' AND md5(content) = 'f53933664916a1e858471f76d1828923';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Large lists of websites to block, such as malware, ads or adult sites, downloaded from a web address and refreshed every night. They add to the rules in **Policies** and **Categories**.

**Add a list.**
1. Click **+ Add Blocklist**, enter a name and the list's web address, and pick its format.
2. Sync it, and make sure it says **Active**.
3. Click **Assign** and choose the policies that should use it. You can also turn lists on in a policy, on its **Blocklists** tab.

**Formats.** You can change the format later.
- **Plain domain list:** one domain per line.
- **Hosts file:** `0.0.0.0 example.com`.
- **Dnsmasq:** `address=/example.com/`.
- **URL patterns:** entries such as `*.example.com/` or full web addresses. Entries for a single page or folder are skipped, because DNS filtering works on whole websites.

A domain that appears twice in a list counts once, so the number shown is what is really blocked.

For a few websites of your own, add them to a policy's **Allow / Block** tab. For many, use **Import Website List**.$kb$
WHERE slug = 'blocklists' AND md5(content) = 'faa3a50e62b552c589738613db9b3a48';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Every page students opened in Chrome with the ClassGuard extension, at school and at home, whether it was allowed or blocked.

Filter by date, web address, action or student. For a blocked page, **Why?** shows the rule that blocked it. To see one student, open them from **Users** and click **Full history**.

- Apps, other browsers and devices without the extension don't show here. For the school network, use **DNS Logs**, which covers every device but shows only website names, not pages.
- History is kept for 90 days, unless your server is set up differently. See **Settings**.
- What people type into AI websites is under **AI Chats**, if your school records it.$kb$
WHERE slug = 'browser-history' AND md5(content) = 'a97d06fde15c29b6c4c37dd79ddb0f24';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Groups of websites, such as Gambling or Education, that policies can block, allow or just watch. ClassGuard sorts millions of websites into them for you.

**The tabs.**
- **Categories:** every category, with its risk level and websites. **Default block** means it's blocked unless a policy allows it.
- **Policy Rules:** what each policy does with a category. **Block** stops it, **Allow** opens it even if a blocklist has the site, and **Monitor** records it without blocking.
- **Domain Lookup:** which category a website is in. If it's wrong or missing, set it here. Your choice takes priority over the downloaded lists.
- **Sources:** where the lists come from, and when they were last downloaded. They refresh every Sunday morning, and **Sync now** does it right away.

ClassGuard also sorts new websites each night by words in their names, such as "casino". Unknown websites that students open can be checked by **Site Review**.

To categorize many sites at once from a CSV file, use **Import website list**. Categories set by hand or imported belong to this server, take priority over the downloaded lists, and are included in configuration backups.

**Add a category** creates one of your own, such as "Fundraising". It belongs to this server and isn't blocked until a policy blocks it. Open it to delete it, once no sites or policies use it.$kb$
WHERE slug = 'categories' AND md5(content) = '02126b554827cd7dd84f2cea58a7b152';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Every message between staff and students in ClassGuard's class chat, including attachments and messages that someone deleted.

Deleting a message only hides it from the people in the conversation. It stays here, marked as deleted.

Filter by student or teacher. For what people type to AI chatbots, see **AI Chats**.$kb$
WHERE slug = 'chat-audit' AND md5(content) = 'ff897a38740ac05a9dcbbffc4429ed50';

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'classpulse', 'ClassPulse', 'Classroom',
  $kb$Interactive lessons. Students answer questions on their own devices while you teach, and you see the answers as they come in.

**Make a lesson.** Open **Lesson Library** and click **+ New Lesson**. Add slides, then add questions to them: **Multiple Choice**, **True / False**, **Short Answer** or **Exit Ticket**. **Import Slides** brings in a Google Slides deck as pictures and leaves your deck unchanged. Teacher notes are never shown to students. Set the status to **Published** when it's ready.

**Teach it**
1. Start it from the lesson, or with **Launch Lesson** in a running class.
2. Students join with the code on your screen and their school account, so answers are saved under their names.
3. Move through the slides. Students see the same one you're on, and can raise a hand for help.
4. **Show to Class** opens a screen for the projector, with the join code and live results. You can hide an answer from it.

**Pulse Score** combines how many students answered (40%), how many were right (40%) and how many stayed on the lesson (20%).

After you end the session, the results are under **Recent Sessions**.

**Organize and share.** Use folders and tags in the library. **Share** lets one person or all staff see and copy a lesson.

**For admins.** **ClassPulse** under **Policies & Safety** sets how long answers are kept (90 days to start with) and whether teachers can share lessons. Drawing answers are planned, but don't work yet.$kb$,
  ARRAY['/classpulse', '/admin/classpulse'], '0.42.2'
) ON CONFLICT (slug) DO NOTHING;

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$The first page for admins. It shows the last 24 hours and refreshes every minute.

- **System** shows whether ClassGuard is working, which server you're connected to, and its version.
- **DNS numbers:** how many lookups were made, allowed and blocked, with a chart. DNS (Domain Name System) turns a website's name into its address, so almost every page visit starts with a lookup.
- **Top Blocked Domains** and **Most Active Students** link to the details.
- **Internet Health** shows whether ClassGuard can reach the internet and look up names. It checks every 2 minutes, and **Check now** does it right away. You need the **Internet Health** permission to see it.
- The buttons at the bottom open common pages. You only see the ones your roles allow.

**The menu.** Click a category on the left, such as **Policies & Safety**, **DNS & Network** or **Device Fleet**, to open its pages in a panel beside it. The icon to the right of the **Live** status switches between this and one full list, and each browser remembers the choice.

**If System says "Degraded",** open **System Health** to see which part has a problem. With more than one server, look at **High Availability** too.$kb$
WHERE slug = 'dashboard' AND md5(content) = 'acbe736d6c43163c2791fe3342c95542';

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'device-fleet', 'Device Fleet', 'Device Fleet',
  $kb$Every device you manage, from Google Admin, Mosyle and Snipe-IT, in one place. Connect those under **Integrations** first.

- **Overview:** totals and warnings, and when each system last updated.
- **All Devices:** search and filter every device, and export the list.
- **Chromebooks:** when Google stops updating each one. This is its AUP (Auto Update Policy) date. You can also disable devices, turn them back on, or deprovision them.
- **Apple Devices:** Macs, iPhones and iPads from Mosyle, and whether they have the latest system. **Push Certificate Status** helps when Apple's push certificate was replaced and devices have to be enrolled again.
- **Offline Devices:** devices nobody has seen lately.
- **Lifecycle & Warranty:** end-of-update and warranty dates, for planning replacements.

**Mac App** and **Cross-System Sync** have their own articles. To find a lost Chromebook or Mac, use **Lost Mode**.

**Disable or deprovision?** A disabled Chromebook can't be used until you turn it back on. **Deprovisioning can't be undone from ClassGuard.** The Chromebook has to be wiped and enrolled again.

**If an update date looks wrong,** check its label. **Live from Google** is the date for that device. **Model estimate** is a guess from the model. Some models only get their longer support if your school turned it on in Google Admin, and ClassGuard marks those.

The lists refresh every night at 2:30 by the server's clock.$kb$,
  ARRAY['/fleet'], '0.42.2'
) ON CONFLICT (slug) DO NOTHING;

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$A record of who looked at whose screen, and when. It lists every time someone:

- started or stopped a **Live View** of a student's browser
- opened a student's screenshot, or the list of them
- opened, reviewed or deleted an AI chat of a student or staff member

Nobody can change or delete an entry in ClassGuard, not even a super admin. Filter by the person who looked, the person they looked at, or the action.

Looking at where a lost Mac is gets recorded too, on that Mac's page under **Lost Mode**.$kb$
WHERE slug = 'device-view-audit' AND md5(content) = 'e85059846b5726668e591b78c2dbf9f3';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Hands out network addresses to devices. DHCP (Dynamic Host Configuration Protocol) gives each device an IP address when it joins the network. ClassGuard uses a DHCP server called Kea.

- **Subnets:** the networks Kea serves, and the range of addresses it can hand out in each.
- **Reservations:** devices that always get the same address. Add them one at a time or import a CSV file.
- **Active Leases:** which device has which address right now. You can export the list, or end a lease early.
- **Options:** settings sent along with the address, such as DNS and time servers. Set them for every subnet or for one.

**Import Windows Scope** copies a scope from a Windows DHCP server. Click **Preview** first, because the import starts serving those addresses right away.

Changes go to Kea when you save, and ClassGuard sends everything again every 10 minutes. **Sync to Kea** does it right away.

**Related pages.** **IPAM** is where you plan and document your networks, and a subnet there can turn on DHCP. For IPv6 addresses, use **DHCPv6**. To give devices a DNS name automatically when they get an address, see **Settings**, on the **DNS & Retention** tab.$kb$
WHERE slug = 'dhcp' AND md5(content) = 'ee0e834d1f5941667fa780287d574843';

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'dhcpv6', 'DHCPv6', 'DNS & Network',
  $kb$Hands out IPv6 addresses, the newer and longer kind of network address. It works like **DHCP**, with the same tabs: **Subnets**, **Reservations**, **Active Leases** and **Options**.

You only need it if your internet provider and router use IPv6.

**Before it works,** your router has to be set up too. ClassGuard hands out addresses and answers DNS, but the router still announces the network. Open **Router setup required** at the top of the page for the steps.

**Reservations use a DUID** (DHCP Unique Identifier), not the device's MAC address. Find a device's DUID under **Active Leases** once it has an address.$kb$,
  ARRAY['/admin/dhcpv6'], '0.42.2'
) ON CONFLICT (slug) DO NOTHING;

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Every website lookup that ClassGuard's DNS filter answered: when, which device or student, which website, and whether it was allowed or blocked. DNS (Domain Name System) turns a website's name into its address.

- **All queries** lists each lookup. **Unique blocked domains** shows each blocked website once, with how often it was blocked.
- Click a website to see where its name points right now.
- **Why?** shows the rule that blocked it. **+ Allow** adds the site to the allow list of the policies you choose.

It covers every device that uses ClassGuard for DNS, including phones, iPads and printers. It shows website names only, not pages, and many lookups come from apps and ads that nobody opened on purpose. For the pages students opened, use **Browser History**.

Lookups are kept for 90 days, unless your server is set up differently. See **Settings**.$kb$
WHERE slug = 'dns-logs' AND md5(content) = '1b79adf30397f3ab8053e03721328db1';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Names for devices and services on your own network, such as `printer.school.local`. ClassGuard answers these itself, instead of asking the internet.

**Zones and records.** A zone holds the names under one domain. Add a **Forward** zone to turn names into addresses, or a **Reverse** zone to turn addresses into names. Then select it and click **+ Add Record**. In the name box, `@` means the zone itself.

- **Import Windows Zone** copies a zone exported from a Windows DNS server. Click **Preview** first.
- To delete several records, tick them. You'll be asked to type DELETE.

These records don't block or allow anything. They only say where a name points.

- Devices can get a name automatically when they join the network. See **Settings**, on the **DNS & Retention** tab.
- To send lookups for a Windows Active Directory domain to its own server, use **DNS Forward Zones** under **Network Infrastructure**.$kb$
WHERE slug = 'dns-records' AND md5(content) = '31225f7c2499c13d206adefedc65f52e';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Charts and totals of website lookups for the last hour, day, week or month. DNS (Domain Name System) turns a website's name into its address.

- **Total Queries, Allowed, Blocked and Block Rate** show how much is being filtered.
- **Cache Hit Rate** is the share of lookups ClassGuard answered from memory. Higher is faster.
- **Query Volume** shows the trend.
- The lists show the websites blocked most often and the most active students.

For one device, student or website, use **DNS Logs**. For a PDF to file or share, use **Reports**.$kb$
WHERE slug = 'dns-stats' AND md5(content) = '6b4e09eaa65b1bdaa5061bf6c559487c';

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'dry-run', 'Dry Run Mode', 'System',
  $kb$Turns off blocking for a short time, to find out whether ClassGuard is what's stopping something from working. Only super admins can turn it on or off.

**Students can open blocked sites while it's on,** so choose the shortest time that will do: 30 minutes, 1, 2 or 4 hours. It ends by itself. You have to type CONFIRM to start it. To run ClassGuard beside another filter for longer, use **Passive Mode** instead.

**Off while it's on**
- Blocklists, categories and the block rules of every policy, on the school network and in students' Chrome.
- Blurred pictures.

**Still on in Chrome**
- Lessons, Penalty Box and lockdown tests. On the network, they don't block.
- Safe search, YouTube settings and the limit to school Google accounts.

ClassGuard keeps recording. Under **DNS Logs**, lookups that would have been blocked are marked **would block**, and you can filter for them. Chrome follows a change within about a minute.$kb$,
  ARRAY['/admin/dry-run'], '0.42.2'
) ON CONFLICT (slug) DO NOTHING;

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Finds students who may have gone around the filter. It lists Chromebooks that are on the school Wi-Fi but send no lookups to ClassGuard's DNS filter, for example because someone changed the DNS server or uses a VPN. It works even if the ClassGuard extension is turned off.

**How it decides.** It checks every 15 minutes. A device first shows as **Pending**. If the next check finds the same thing, it becomes an alert: signed-in staff see a banner, and the people listed under **Safety Alerts** get an email. When you've dealt with it, click **Resolve**.

**What it needs.** The student's Chromebook has to be assigned to them in Google Admin, and your Wi-Fi controller has to be connected under **Network Infrastructure**.

**What it skips.**
- Shared, cart and kiosk devices: any account assigned to more than one device.
- Staff devices.
- Devices that aren't on the school Wi-Fi.

**Active Hours,** at the top of the page, limits checks to the school day, so a Chromebook left on overnight doesn't raise an alert. The times follow the server's clock, which is UTC (Coordinated Universal Time) unless your server is set up differently. If alerts come at odd hours, check that first.$kb$
WHERE slug = 'filter-bypass' AND md5(content) = '1dc781e17887880526f59cd995de6cda';

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'filter-groups', 'Filter Groups', 'Policies & Safety',
  $kb$Stricter filtering for certain students, such as after repeated misuse, without cutting them off completely like the **Penalty Box** does.

1. Create the stricter policy under **Policies**.
2. Click **+ New Filter Group**, name it and choose that policy.
3. Search for students and add them.

The group's policy replaces the one from their Google OU (organizational unit) for as long as they're in the group. A policy assigned to the student personally still comes first. Remove a student to put them back on their usual policy. While a group has no policy, its students keep theirs.

For ordinary groups, such as a grade level, use **Groups**.$kb$,
  ARRAY['/admin/filter-groups'], '0.42.2'
) ON CONFLICT (slug) DO NOTHING;

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Named lists of people, such as "Elementary" or "9th Grade", that a policy can apply to all at once.

- **Google Workspace** groups come from Google. Change their members in Google Admin.
- **ClassGuard** groups are your own. Click **+ New Group**, then add members by email address.

To use a group, open a policy, go to its **Assignments** tab and choose **Group**. Groups can also be used for Wi-Fi rules under **RADIUS / NAC**, for VPN access and for **Unblurred Pictures**.

For students who need stricter filtering, use **Filter Groups**.$kb$
WHERE slug = 'groups' AND md5(content) = '7f143c3b6c52f6dd312e0f32a263a463';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Runs ClassGuard on more than one server, so filtering keeps working if one fails. High availability means that another server takes over by itself. To install a new version, see **System Updates**.

**How it works**
- The **primary** server holds the database that everyone changes. Each **standby** server keeps a copy.
- Devices use one shared IP address, also called the virtual IP or VIP. It moves to a standby if the active server stops. The servers agree on this with VRRP (Virtual Router Redundancy Protocol), through a program called keepalived.
- Every server answers DNS lookups with its own copy of the filter. Categories and DNS records refresh every 10 minutes, and each server downloads blocklists itself, so a standby can briefly be behind.

**Shared Address** shows which server holds the shared IP address right now, and whether each server uses the saved settings and password. The password itself is never shown. Exactly one server should hold the address. The page warns you when:
- More than one server holds it. They probably can't see each other, so check the network between them.
- No server holds it, so nothing answers on that address.
- A server's settings or password differ from the saved ones. A change you've just saved shows as **Change on its way** for the first few minutes.
- keepalived isn't running on a server, so it can't take over.

A server that is switched off, or hasn't reported for a few minutes, is listed with the reason.

**After a failover,** the first server doesn't take the address back by itself when it returns. That is on purpose, so the address doesn't jump back and forth.

**If the primary is gone for good,** a standby still filters, but nobody can change settings until it becomes the primary. Click **Promote to Primary** on it, or turn on **Automatic Database Promotion** ahead of time. Never promote one while the old primary is still running: both would then accept changes, and one set would be lost. Automatic promotion is safer with three servers, because two have to agree.

**Add a server.** Click **+ Add Server** to get an invite token. On the new server, open **High Availability**, go to **Join a Primary Cluster**, and enter this server's address and the token. The token works once, within 7 days.

**HTTPS.** **TLS Certificate** gets a free certificate from Let's Encrypt and renews it, so the site opens securely.

**Firewall / Ports Reference** lists what to allow between the servers and from the internet.$kb$
WHERE slug = 'ha-cluster' AND md5(content) = '68f0602b3429b4aea8aa67d76855fe58';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$A record of every time someone used **View as this teacher**: who started it, each change they made, and when it ended. Nobody can change or delete an entry in ClassGuard.

**Viewing as a teacher** shows ClassGuard the way that teacher sees it, which helps when they report a problem.

- Start it from the teacher's page under **Users**. It needs the **Impersonate Teachers** permission with Edit.
- A banner shows while it's on. Click **Exit impersonation** to go back to your own account. It also ends by itself after 30 minutes.
- It works for teachers only, not for admins or students. You can't view as a teacher whose extra roles allow more than yours do.$kb$
WHERE slug = 'impersonation-audit' AND md5(content) = '0e355816d66557c3bf746b946d03493a';

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'infosec-iq', 'Infosec IQ', 'Policies & Safety',
  $kb$Shows how staff are doing in Infosec IQ, a separate service for security training and practice phishing emails. You need an account with them. Connect it under **Integrations**, on the **Infosec IQ** tab.

- **Dashboard:** training completion, average risk, how often people click practice phishing emails, and who is at high risk.
- **Grade Cards:** a letter grade for each person. Open one for the details, or download an exit ticket PDF for one person or everyone.
- **Learners:** everyone in training, with their risk score. You can export the list.
- **Campaigns:** each practice phishing campaign, and who opened, clicked or reported the email.

**Update the numbers** by running a sync on the **Infosec IQ** tab. They don't update by themselves.

These are records about staff, so give the **Infosec IQ** permission only to people who need it. For a PDF summary, use **Reports**.$kb$,
  ARRAY['/admin/infoseciq'], '0.42.2'
) ON CONFLICT (slug) DO NOTHING;

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Connects ClassGuard to your other systems. Passwords and keys are entered here, can be changed at any time, and aren't shown again after you save them.

- **Overview:** what's connected, and when each last updated.
- **All Devices:** one list of every device, combined by serial number.
- **Google Workspace:** user accounts, groups and Chromebooks, signing in with Google, the Chrome extension and YouTube categories. **Rules by OU** decides which account type people in each organizational unit get, and whether their screens may be locked.
- **Mosyle:** Macs and iPads. Mosyle is an MDM, a mobile device management system.
- **Snipe-IT:** inventory.
- **Zammad:** help desk. It can open a ticket for a safety alert, a filter bypass or an unblock request, each in the group you choose.
- **Zabbix:** server monitoring, and the link for the wall display.
- **Infosec IQ:** staff security training.
- **API Tokens:** keys for other programs that read from ClassGuard.
- **IPAM Import:** a one-time move from phpIPAM.

You only see the tabs your roles allow.

**What updates by itself.** Chromebooks, Mosyle and Snipe-IT refresh every night at 2:30 by the server's clock. Google **users and groups** don't. Click **Sync users/groups** when students or staff change. Someone who isn't in ClassGuard yet is also added the first time they sign in with Google.

Wi-Fi and switch controllers are added under **Network Infrastructure**. To keep Snipe-IT matched with Google Admin and Mosyle every night, see **Cross-System Sync**.$kb$
WHERE slug = 'integrations' AND md5(content) = '942ac671019c4cd736f4a1c3120b8e0e';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Plan and document your network addresses. IPAM stands for IP Address Management.

This is the plan. **DHCP** shows which addresses are being handed out right now.

**The tabs**
- **Subnets:** your networks, how full they are, and the addresses in each. You can split a subnet and see its history of changes.
- **VLANs:** virtual networks (Virtual Local Area Networks) that keep groups of devices apart.
- **VRFs:** separate routing tables (Virtual Routing and Forwarding), for networks that reuse the same addresses.
- **Sections** and **Locations:** ways to group subnets, such as by building.
- **BGP:** address ranges announced to your internet provider (Border Gateway Protocol).
- **NAT:** which private address uses which public one (Network Address Translation).
- **Multicast:** group addresses, for example for phone paging.
- **Calculator:** works out the range and size of a network.
- **Activity:** who changed what.

**Filled in for you.** Addresses update from DHCP leases every 2 minutes, and from your Wi-Fi controllers, Google Admin and Mosyle every 15 minutes. Turn on **Presence scanning** for a subnet to ping its addresses every 10 minutes. An **Alert threshold** marks a subnet that is getting full.

**Import and export.** Use CSV files on the **Subnets** tab. To move from phpIPAM, upload its database export under **Integrations**, on the **IPAM Import** tab. Do that once, on an empty IPAM.$kb$
WHERE slug = 'ipam' AND md5(content) = 'af1f73b9c8d78f4465525de595a71946';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Locks selected students to a single test page — typically a Google Form — for the duration of a test, so they can't browse anywhere else.

**Starting a test.** On the **Active Lesson** page, select the students (or none for the whole class), click **Lockdown Test**, paste the test URL and optionally set a duration in minutes. Each student's device is pinned to that page: other tabs and windows are closed, new ones are closed as they open, and only the test page (plus the Google resources it needs) loads.

**What the teacher sees.** Every escape attempt — a new tab or window, switching tabs, closing the test tab, or switching to another app — is corrected where possible and logged live on the student's card, with a running count.

**Ending a test.** A lockdown ends when the teacher clicks **End** on the student's card, when its duration runs out, or from the district-wide **Lockdown Tests** page (active tests with time remaining and an **End Lockdown** button), which is also where to release a student if a lockdown needs to end early.

**Reliability.**
- If a device is offline when the time runs out, it releases the lock by itself at the end time and returns to normal filtering, rather than waiting to reconnect.
- If a Chromebook's lid is closed mid-test, the lock's protections resume when it wakes.

**Limits.** This is a *soft* lock enforced by the ClassGuard browser extension: it controls the browser, but it can't stop a student switching to another application — that is detected and reported instead. It applies to devices running the ClassGuard extension. Staff accounts are never locked, and neither are people in a Google OU that your admin set to never lock.

Independent of **Penalty Box** — this is a deliberate, time-boxed restriction for an assessment, not a disciplinary action.$kb$
WHERE slug = 'lockdown-tests' AND md5(content) = '2123b9b164d997ff7d33ad1850b450bd';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Find lost or stolen Chromebooks and Macs. The two work differently, so each has its own tab.

## Chromebooks

Disable or re-enable a Chromebook remotely through Google Admin, and see its last known network information (access point and Wi-Fi network) if it has any. That comes from **Network Infrastructure**.

- **No GPS or geolocation data** is exposed for ChromeOS devices by any Google API. This can tell you the last access point it was seen on, not a location on a map.
- The **lock-screen message is a single static, domain-wide setting**, configured once in Google Admin Console. This page can't customize the message per incident.

## Macs

For Macs with the ClassGuard app (see **Mac App**), version 0.4.0 or newer.

1. Find the Mac and click **Mark lost**. You can add a note for other staff.
2. It reports where it is about every 5 minutes. Click the place to open it in Google Maps.
3. When you have it back, click **Mark found**. It stops reporting.

**What it needs.** The Mac has to be on, online and signed in, with Location turned on for ClassGuard. macOS doesn't let a school turn that on silently, so ask for it ahead of time with **Cover the screen until Location is on** under **Mac App**. Macs have no GPS. They work out where they are from nearby Wi-Fi, so expect a building, not a room.

**It doesn't lock the Mac.** Use your MDM for that.

**Treat it as a clue, not proof.** Someone with technical skill who has the Mac could send a false place.

**Privacy.**
- Places from while a Mac was lost are erased 30 days after you mark it found, or sooner with **Erase now**.
- Each Mac's page lists who looked at where it is.
- The ClassGuard menu on the Mac says when the school can see where it is.

**All the time.** By default, only Macs marked lost report. A school can choose **All the time** under **Mac App** instead. Every Mac then reports about every 15 minutes, on and off campus, and only its latest place is kept unless it is lost. Some states limit tracking where students are, so ask your school's attorney first. Someone has to confirm that it follows policy and the law and that families were told, and ClassGuard records who and when. Switching back erases the saved places of Macs that aren't lost.

**Permissions** (see **Roles & Permissions**). **Lost Mode** covers Chromebooks. **Lost Macs** has View to see where Macs are, Edit to mark them lost or found, and Delete to erase places. **Choose when Macs report location** is separate. Only super admins have the Mac ones until you tick them for a role.$kb$
WHERE slug = 'lost-mode' AND md5(content) = '38b005628f65bad755d597ff34fac8b6';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Connects ClassGuard to your Wi-Fi and switch controllers, and shows which devices are on the network and where.

- **Controllers:** add your UniFi, Meraki, Aruba or Ruckus controller, then click **Test**. You can add several. ClassGuard updates from them every 15 minutes, and **Sync Now** does it right away.
- **Clients:** every connected device, with its access point or switch port, VLAN (virtual network) and address. **Details** adds what other systems know about it, such as who it's assigned to.
- **Access Points:** each access point, with its number of clients and signal strength.
- **DNS Forward Zones:** sends lookups for one domain to another DNS server. Use it for a Windows Active Directory domain, so school computers can use ClassGuard for DNS and still find their domain.

**Other pages rely on this.** **Filter Bypass Alerts** needs it to know which Chromebooks are on the school Wi-Fi, and **Lost Mode** uses it to show where a Chromebook was last seen. **IPAM** and **RADIUS / NAC** fill in addresses, access points and switches from it.$kb$
WHERE slug = 'network-infra' AND md5(content) = 'e714ae6875f3e4bbc580d116a1466701';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Simple network tests that run on the ClassGuard server, not on your computer.

- **Public IP Address (per node):** the address each ClassGuard server shows to the internet. Give it to a company that needs to allow your server. Two servers can have different addresses.
- **Ping:** checks whether a device or website answers, and how fast.
- **Traceroute:** shows the steps on the way to it, up to 20. It can take a few seconds.

Enter a name or an IP address. Because the tests run on the server, they tell you what ClassGuard can reach, which may differ from what a student's device can reach.$kb$
WHERE slug = 'network-tools' AND md5(content) = '2fe2b72b47a64a1b0f47b9cc199fb958';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Checks that clocks are right, and can make ClassGuard the time server for your network. NTP stands for Network Time Protocol.

Wrong clocks cause problems that are hard to trace, such as failed sign-ins and secure websites that won't open.

- **Servers to watch:** click **+ Add Server** to add a time server. ClassGuard checks each one every 5 minutes and shows whether it answers.
- **Serve time to your network:** turn on **Enable NTP server config generation**, and list the networks that may use it. Until you list one, it answers nobody. Then point your devices at each ClassGuard server, for example with the **NTP Server** option under **DHCP**.
- **Devices Polling This Server** lists the devices that get their time from ClassGuard.$kb$
WHERE slug = 'ntp' AND md5(content) = '85af8b08003bc25c3ad4b99d6707fab3';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Penalty Box blocks a student's web browsing until someone releases them. It's a behavioral step, separate from the test lock in **Lockdown Tests**.

**What the student experiences.**
- Every website is blocked. The student sees a page titled **Your Internet Access Is Restricted** that tells them to see their teacher.
- Google sign-in pages still work, so the student can still sign in to their account.
- The ClassGuard browser extension shows the student's status as **Restricted**.

**Restricting a student.**
- Open a class from **My Classes**, or go to the live class view, and click **Restrict** next to the student. It takes effect within moments. You can only restrict students in your own classes. Staff accounts can't be restricted, and neither can people in a Google OU that your admin set to never lock.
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
WHERE slug = 'penalty-box' AND md5(content) = '173d6ba5eca8a5a144e2ce2a3aa4a75c';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Keeps track of the school's phones, extensions and phone numbers. It's a record: changing something here doesn't change your phone system.

- **Phones:** each phone's extension, name, room and network details. **Columns** chooses what you see.
- **Caller ID**, **DID Numbers** (outside numbers that ring an extension directly), **Ring Groups**, **Paging Groups**, **Parking Lots** and **Extension Rules** hold the rest of the setup.
- **Change Workflow:** tracks moves, such as over the summer. Create a period, add a change for each person or room, and tick off its tasks.

**Import.** Click **Download Template**, fill in the Excel file, then use **Import Template** and check the preview. Importing it again updates the same phones.

**The directory.** Teachers search it under **Phone Directory**. **Download Directory** makes a Word file to print, and **Directory Title** sets its heading. To leave a phone out, such as a paging speaker, turn off **Show this phone in the printed directory** for it.$kb$
WHERE slug = 'phone-system' AND md5(content) = 'c531577d38db5305f00e8d830c1f2dcd';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$The filtering rules: what's blocked, what's allowed, and for whom. ClassGuard filters students. Staff and other devices on the school network only get the **DNS Network Policy**, described below.

**Which policy a student gets.** The first match wins:

1. A policy assigned to that student.
2. A policy assigned to one of their groups, including **Filter Groups**.
3. A policy assigned to their Google OU (organizational unit). The most specific OU wins.
4. The district default policy.

A running **Focus** lesson, the **Penalty Box** and a lockdown test come before all of these. To see what a student gets, open them from **Users** or use the **Filter Simulator**.

**The tabs**
- **Settings:** the policy's name, whether it blocks or allows by default, and **Safety Options**. **Allowlist-only mode** blocks everything except the sites you list.
- **Allow / Block:** websites to allow or block. A website includes everything under it, so `github.com` covers `api.github.com`. You can import a CSV file or a GoGuardian export. Rules for part of a website, such as one folder, work only in Chrome with the extension.
- **Categories:** block, allow or monitor whole categories.
- **Blocklists:** which downloaded lists this policy uses.
- **YouTube:** block YouTube categories, or allow only some, and set rules for single videos.
- **Assignments:** who gets the policy. Choose **On-Campus only** or **Off-Campus only** to filter differently at school and at home. **DNS Subnet** covers devices without the extension on one network, such as iPads.

**DNS Network Policy.** One policy can be the minimum for every device on the school network, including staff and guests. A student's own policy can add to it, but can't open what it blocks.

Changes reach students within about a minute. Policies are the same all day, and don't follow the bell schedule.

**Safety Options** in the policy editor are enforced by the Chrome extension, including during lessons:

- **Force safe search on Google and Bing** locks searches to safe search. It's checked by default on every policy.
- **YouTube Restricted Mode** hides mature videos. It also applies when youtube.com is on an allow list, such as a lesson's allowed sites.
- **AI in Google Search** has three switches, all off by default. Google Search itself stays on.
  - **Block AI Overviews** opens searches in Google's "Web" results view, which shows links only. Quick answers (weather, calculator, definitions) go away as well.
  - **Block AI Mode** hides the AI Mode tab, and links to it open normal results instead.
  - **Block Google Lens** turns off searching with a picture.

The extension can't reach Chrome's own Lens and AI Mode buttons (address bar, New Tab page, side panel). Turn those off with the Chrome policies `AIModeSettings` = 1 and `SearchContentSharingSettings` = 1, in Google Admin for Chromebooks or your MDM for Macs.

**Google Accounts**, also under **Safety Options**, controls which Google accounts students can use. It's off by default. Turn on **Only allow school Google accounts** and list your school's domains. If staff and students have different domains, students only need theirs. While it's on:

- Google refuses personal accounts and other schools' accounts in Gmail, Drive, Docs, Classroom and its other sites.
- Google Search, files that other people share with the student, and **Sign in with Google** on other websites keep working with the school account.
- Staff aren't affected, because policies apply to student accounts only. They can still add another account inside their school Chrome profile.
- YouTube isn't part of Google's limit. A student who already signed in there with a personal account may stay signed in until they sign out.

ClassGuard enforces this in Chrome wherever its extension runs. Close the ways around it in Google Admin, under **Devices > Chrome > Settings**, with the student OU selected:

1. **User experience > Sign-in to secondary accounts:** choose **Allow users to only sign in to the Google Workspace domains set below** and enter the same domains. This covers accounts added to the Chromebook itself.
2. **User experience > Browser guest mode:** prevent guest logins.
3. **Security > Incognito mode:** disallow it.
4. Stop students from adding Chrome profiles: set the Chrome policy `BrowserAddPersonEnabled` to false.

On Macs managed with an MDM, set the same things with the Chrome policies `AllowedDomainsForApps` (domains separated by commas), `BrowserGuestModeEnabled` = false, `IncognitoModeAvailability` = 1 and `BrowserAddPersonEnabled` = false. On Macs that staff use too, apply them only to students' devices.$kb$
WHERE slug = 'policies' AND md5(content) = '54dc8860b5eef5a1b91f07bd52212437';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Shows whether ClassGuard would block a website, and why, without opening it.

1. Choose **Resolve automatically** to test what a student or a network address would get, or **Test a specific policy** to check one policy's rules by themselves.
2. Pick the student, the source IP address or the policy.
3. Enter the website and run the test.

**Decision Trace** lists each check in order, and marks the one that decided. Use it before you roll out a policy change, or to explain to a parent or teacher why a site was blocked.

It tests whole websites. Rules for a single page, YouTube videos and safe search are enforced in Chrome and aren't part of the test.$kb$
WHERE slug = 'policy-simulator' AND md5(content) = '4c1d877254249373e949ef6016760c71';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Controls who and what can join your Wi-Fi and wired network. It's separate from website filtering.

RADIUS (Remote Authentication Dial-In User Service) is how access points and switches ask ClassGuard whether to let someone in. NAC (Network Access Control) is the list of devices you allow or block. The answer can also put a device on a certain VLAN, a separate virtual network.

**Devices / NAC** lists devices by status: **approved**, **pending** or **blocked**. Devices from Mosyle, Snipe-IT and Google Admin are added and approved every 30 minutes. Block a device here to keep it off networks that check with ClassGuard.

**Wi-Fi Policies** decide which network (SSID) people can sign in to with their Google account, and which VLAN they get. A policy can be for a person, a group, a Google OU (organizational unit), an email domain or everyone. Google sign-in needs **Secure LDAP** under **Integrations > Google Workspace**.

**Sign-in Log** shows who was let in or turned away, and why. Look here first when someone can't connect. **User Devices** lists the devices each person has signed in with.

**UniFi Setup** creates ClassGuard's RADIUS profile on your UniFi controller and applies it to your Wi-Fi networks.

**Sessions** lists the devices connected right now. **Disconnect** tells the network equipment to drop a device, and the session is only marked ended once that's confirmed. The device can sign in again; to keep it off the network, block it.

- UniFi Wi-Fi devices are disconnected through the UniFi controller, so its account under **Integrations** needs Full Management of the Network app.
- Other equipment needs RADIUS disconnect turned on (also called CoA or dynamic authorization), with this server allowed to send it. If it doesn't use port 3799, change the **Disconnect port** of its NAS client.
- If the equipment refuses or doesn't answer, the page says why. **Remove from list anyway** clears a leftover session without disconnecting anything.

**NAS Clients** (network access servers) lists the access points and switches allowed to ask ClassGuard about sign-ins. Each shares a secret with ClassGuard, and it has to match on both sides. **Change shared secret** gives all of them, or all from one vendor, the same new secret:

- **UniFi:** the RADIUS profile on the controller is changed too, so there's nothing to do on each device. This covers every profile that points at ClassGuard. If the controller can't be reached or refuses, nothing is changed on either side.
- **Other vendors:** enter the new secret on the equipment, or in its own controller, yourself. Sign-ins through it fail until you do.

New sign-ins can fail for a minute or two during the change. The button needs the **Change NAS secrets in bulk** permission.

**Certificates** lets managed Macs and iPads join Wi-Fi with their own certificate, so nobody types a password. To set it up, a super admin:

1. Sets up HTTPS with a Let's Encrypt certificate, if that isn't done yet.
2. Creates the certificate authority on the **Certificates** tab, enters the Wi-Fi network's name and clicks **Turn on**. The network must use WPA2 or WPA3 Enterprise with ClassGuard as its RADIUS server.
3. Downloads the Apple profile, adds it to the MDM (mobile device management system) as a custom profile, and assigns it to one test device before the rest. The device needs another network connection to get its certificate.

- Only devices with the status **approved** in **Devices / NAC** can get a certificate or connect. They're found by serial number, so sync your devices first.
- To cut off a lost device, block it there. Use **Disconnect** under **Sessions** if it's connected right now.
- The profile contains a code that lets a device ask for a certificate, so keep it private. If it leaks, replace the certificate authority. Every device then needs the new profile.
- If a device doesn't connect, look at **Certificate requests** on that tab, then at **Sign-in Log**.

**High Availability** on this page sets the shared address that your access points and switches use, so sign-ins keep working when another server takes over.$kb$
WHERE slug = 'radius' AND md5(content) = 'bbf7e3f178d4d329fa2cf2fa4e84e037';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$PDF reports you can save or share. Choose a type, pick the dates if it asks, and generate it.

- **IPAM Subnet Utilization:** how full each network is (IPAM is IP Address Management).
- **DNS Filtering Report:** lookups, how much was blocked and why. It can help document filtering for CIPA (the Children's Internet Protection Act) and E-rate.
- **Device Fleet Health:** devices by system and status, and which haven't been seen lately.
- **Infosec IQ Cybersecurity Awareness:** staff training, grades and phishing test results.
- **ClassPulse Session Summary:** who took part in one ClassPulse session, and their answers. It needs the session ID from the address of the session's page.

Each report is saved under **Recent Reports** the way it was that day. For current numbers, generate a new one.

A parent's report about one student is on that student's page under **Users**.$kb$
WHERE slug = 'reports' AND md5(content) = '946a288fee8a1741b467b5fa78114fd5';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Creates classes and fills in their students from Google Classroom, or from your student information system (SIS) through OneRoster, a standard way to share rosters. To make a single class yourself, use **+ New class** on **My Classes**.

**It doesn't run by itself.** Click **Sync Now** when rosters change, such as at the start of a semester or after schedule changes. Google Classroom has its own tab. For your SIS, add a source on the **OneRoster / SIS** tab, click **Test**, then **Sync Now**.

**Schools.** The **Schools** tab lists the district's schools with their student, staff and class counts. To set it up, add your schools from the suggestions below the list, which come from your Google OU tree, or click **+ Add school**.

- **Google OUs** — a school can list several OU prefixes, e.g. `/Students/High School` and `/Employees/High School`. Users in those OUs, or below them, belong to it.
- **OneRoster** — a sync imports the schools, each user's schools and each class's school. A school you already added under the same name is reused, not duplicated. If your OneRoster key can't read schools, the rest of the roster still syncs.
- **By hand** — add a school on a user's page (see **Users**), e.g. for staff who serve several buildings.
- **Classes** without a school from OneRoster or an admin get one automatically: the teacher's school if they have exactly one, otherwise the school most of the class's students belong to.

Memberships update when schools change, after Google and OneRoster syncs, and nightly. **Recompute now** does it right away. An archived school stays archived, even if OneRoster still lists it, until you restore it.$kb$
WHERE slug = 'roster-sync' AND md5(content) = 'f6ac52309e214545dbaa5ad3f62ec4ed';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Choose which words ClassGuard watches for, and who hears about serious matches.

**Flagged Keywords.** The Chrome extension looks for these words and short phrases on the pages students open. The check happens on the student's device. A match takes a screenshot, which goes to **Screenshots** for review. Give each keyword a category, such as self-harm or violence, because the category decides how serious it is.

**Alerting.** A match with a risk score of 85 or more is urgent:
- Everyone on the **Alert Recipients** list gets an email.
- Every staff member who is signed in sees a red banner.

Less serious matches only appear under **Screenshots**.

- Emails need a mail server. Set it up under **Settings**, on the **Communications** tab, and send a test email there.
- The same people get emails about **Filter Bypass Alerts**.
- Alerts about AI chats go to separate people, chosen under **AI Chats**.
- With **Zammad** connected under **Integrations**, an alert can open a help desk ticket too.$kb$
WHERE slug = 'safety-alerts' AND md5(content) = '5a7b23a7190524689d85b30e6073fdc1';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$How long each student actively used a school device, with the heaviest users first. Choose the dates at the top. It starts with the last 7 days.

- Time counts while the student is signed in to Chrome with the ClassGuard extension and is using the device. Idle and locked time doesn't count.
- It covers Chromebooks and Macs. iPads and phones aren't included.
- This page only reports. It doesn't set any limits.

To give a parent a document, open the student from **Users** and click **Generate Parent Filter Report**. It covers screen time and flagged safety events, and leaves out browsing history and screenshots.$kb$
WHERE slug = 'screen-time' AND md5(content) = '2d95ed4da9d5bf79972b20a8b492db38';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Screenshots of students' browsers that ClassGuard took for a reason, for staff to review. It doesn't take them continuously.

**Why one was taken** (shown as **Trigger**)
- **Keyword Match:** a word from **Safety Alerts** was on the page.
- **Proactive Check:** the site is in a risky category, or ClassGuard doesn't know it.
- **Policy Block:** the student tried to open a blocked page.
- **Teacher Request:** a teacher asked for it.

**Risk** is a score based on the category, whether the page opened, and whether the same thing happened again within 24 hours. 85 or more is urgent and sends an alert. If you use Claude or OpenAI under **AI Classifier**, some also get an AI opinion.

**Reviewing one.** Open it, click **Start review** to assign it to yourself, and write down what was done. Then choose **Mark resolved**, or **Dismiss** if it was nothing.

ClassGuard covers larger pictures it hasn't checked yet, and pictures it blurred, before it saves a screenshot. Every time someone opens a screenshot, it's recorded in **Device View Audit**.$kb$
WHERE slug = 'screenshots' AND md5(content) = '90fcb250960c50babb30ce9fd6b4842d';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Checks the software packages that the ClassGuard server uses for known security problems. It runs every night, and **Run Scan Now** does it right away.

Each finding shows how serious it is, its public number (CVE or GHSA), and whether a fix exists. **CISA KEV Matches** counts problems that the US cybersecurity agency knows are being used in attacks. Treat those first.

**What to do about a finding.** Fixes come with ClassGuard updates, so check **System Updates**. If you're up to date and something serious is still listed, open an issue on ClassGuard's GitHub page.

It covers ClassGuard's own server packages. It doesn't scan your network, your devices, the server's operating system, or the packages behind the admin website, which are checked on GitHub.$kb$
WHERE slug = 'security-scan' AND md5(content) = '98dc9af8cbaaa368eaf45984d2af5079';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Settings for the whole system.

- **Branding:** the logo, name, message, contact and color on the page people see when a site is blocked. Also who can ask to unblock a site, and whether the block page offers a box for a code from **Unblock Requests**. Changes show within 5 minutes.
- **DNS & Retention:**
  - **DNS Engine:** the DNS servers ClassGuard asks when it doesn't know a website's address, and the address of the block page. DNS (Domain Name System) turns website names into addresses.
  - **DHCP → DNS Auto-Registration:** gives each device a DNS name when it gets an address.
  - **Data Retention:** how long lookups and browsing history are kept. It's 90 days unless someone changes it on the server, and the page shows how.
- **Communications:** the mail server for alert emails. Send a test email to check that it works.
- **About:** the version and license, and a button to run the setup wizard again.

**Settings that live elsewhere:** HTTPS and the shared address are under **High Availability**, alert recipients under **Safety Alerts**, and Google, Mosyle and other systems under **Integrations**.$kb$
WHERE slug = 'settings' AND md5(content) = '0c997285ac665ce7966447aaa34d9424';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$How teachers have used ClassGuard over the last 30 days. Use it to see who is using it and who may need help getting started.

**The table** shows each teacher's last login, classes, students, lessons started and Penalty Box use. **Sort by** changes the order.

**Device activity** is how much of a teacher's scheduled periods their students spent active on a device, whether or not a lesson was started. It needs period times in **Bell Schedule**. Without them, it says **No data**.

This page doesn't show what a student is doing. For that, use **My Classes** or **Browser History**.$kb$
WHERE slug = 'staff-analytics' AND md5(content) = 'cd748608a1dd88ab3181a49de2c86c43';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Shows whether each part of ClassGuard is running, and how busy the servers are. It refreshes every 30 seconds.

- **Services:** each part and its version: the database (PostgreSQL), the fast storage (Redis), the DHCP server that hands out addresses (Kea), the DNS filter, the web server (nginx) and ClassGuard itself.
- **Server Resources:** processor, memory and disk use for each server. Act before a disk is full, because ClassGuard can't save anything once there's no space left.
- **External Integrations:** whether Google, Mosyle, Snipe-IT, Zammad and Infosec IQ are connected, or had an error last time.

If a service is down, check for an update under **System Updates**, then restart the server if that doesn't help. To see which server is active, open **High Availability**.$kb$
WHERE slug = 'system-health' AND md5(content) = '7d294ca3bfc36b83c76638f6fb4771c1';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Requests from people who reached a blocked website and asked for access, and requests to show pictures ClassGuard blurred.

**A blocked website.** **Verified** means the person was signed in with their Google account. **Self-reported** means they typed their name, so check who it was.

- **Open it for a while:** click **+ Code** and choose how long, from 30 minutes to 3 days. Give the code to the student, who enters it on the block page. It works once, on the device where they enter it. Categories that schools must block by law (CIPA, the Children's Internet Protection Act) can't be opened this way.
- **Open it for good:** add the site to the **Allow / Block** tab of the right policy. **Approve** marks the request as approved, but doesn't change any policy.
- **Turn it down:** click **Deny**. The reason you enter isn't shown to the student.

**Penalty Box** requests come from a teacher. Approving one does open the site for that student, until they're released.

**Blurred pictures.** Requests marked **Blurred pictures** ask for the pictures on a site to be shown, for example for an anatomy lesson. Students send them from the note that appears where a picture was blurred. Teachers send them for a class, from **Blurred pictures** on the class page. When you approve one, you choose who sees the pictures: the student, the whole class, or another class or group. Approving also needs the "Unblurred Pictures" permission (Edit). See **Unblurred Pictures**.

**Who can ask.** Under **Settings**, on the **Branding** tab, choose whether everyone, only staff or nobody can send requests, and whether the block page offers a box for a code.$kb$
WHERE slug = 'unblock-requests' AND md5(content) = '143887d17903096323efa905fca0a773';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$The full directory of every account in ClassGuard — students, staff, teachers, admins, and superadmins.

Accounts normally come from Google Workspace or your roster, not from this page. New Google accounts are added when someone clicks **Sync users/groups** under **Integrations > Google Workspace**, or when the person first signs in. See also **Roster Sync**. Click into a user for their detail page: role, assigned policy, and — for students — a **Generate Parent Filter Report** button covering screen time and flagged safety events for a date range you choose.

The **School** column shows which school(s) each person belongs to, and the **All schools** menu filters the list by school. A user's page also shows where each school comes from: their Google OU, OneRoster, or added by an admin. Admins can add schools there by hand. Set up the schools themselves under **Roster Sync**, on the **Schools** tab.

The **Roles** column shows each person's account type and extra roles. Super admins can click **Edit** there to change them. A person can have several roles, and what they allow adds together. What each role allows is set in **Roles & Permissions**.

**Account types.** Student, Staff, Teacher, Admin and Super Admin are built in. Use **Staff** for people who work at the school but don't teach. To name other groups, such as paraprofessionals or substitutes, click **Account types**, then **+ Add type**. Choose whether to treat these people as staff, teachers or students:

- **Staff:** gets only what their extra roles give.
- **Teacher:** gets the **Teacher** role.
- **Student:** handled like every other student.

That choice can't be changed later. To treat people differently, add another type and move them to it. If you delete a type, its people go back to the built-in type it was based on.

A super admin gives someone a type with **Edit** in the **Roles** column. To do it for a whole Google OU, use **Rules by OU** under **Integrations > Google Workspace**. Adding, renaming and deleting types needs the **Account types** permission.$kb$
WHERE slug = 'users' AND md5(content) = '5e4980bf82a83e343a350bfddd0d9d1b';

UPDATE kb_articles SET content_version = '0.42.2', updated_at = NOW(), content =
  $kb$Lets staff reach the school network securely from home. VPN stands for Virtual Private Network. ClassGuard runs the VPN server itself, and devices sign in with a certificate instead of a password.

**Setting it up**
1. Set up the shared address under **High Availability**. Devices connect to it.
2. Under **Certificate Authority**, generate the certificate authority, which issues the device certificates.
3. Under **Configuration**, turn on the VPN server and the SCEP server (Simple Certificate Enrollment Protocol, how devices ask for a certificate). Set the range of addresses for connected devices.
4. Forward the VPN's ports to the shared address on your firewall. **High Availability** lists them.
5. Follow **Device Setup Instructions** for Macs and iPads, Chromebooks or Windows. Try one device first.

**VPN Profiles** decide what people can reach. The default profile applies to everyone without another one. Create more to limit a group to certain networks, or to give the IT team full access.

**Sessions** shows who is connected, and who was.

Someone on the VPN is on your network, as if they were at school. Keep that in mind when you choose who gets it.$kb$
WHERE slug = 'vpn' AND md5(content) = 'd7d46a24ec0fb754211da4f5e56eeb7e';

-- The IPv6 article described a page that no longer exists. DHCPv6 covers it now.
DELETE FROM kb_articles WHERE slug = 'ipv6' AND md5(content) = '89eafa7a203d77ba660334a63012dbb0';

UPDATE kb_articles SET category = 'Device Fleet'
WHERE slug IN ('mac-app', 'cross-system-sync') AND category = 'System';
