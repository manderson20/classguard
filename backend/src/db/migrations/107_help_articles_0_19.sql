-- Help articles for v0.19.0 (and the v0.18.0 cross-sync, which never got one).
-- The public wiki is generated from these, see scripts/wiki/README.md.
--
-- An article is only updated while it still has the text it was seeded with in
-- migration 074 (compared by md5), so a school's own edits are never replaced.

UPDATE kb_articles SET content_version = '0.19.0', updated_at = NOW(), content =
  $kb$The actual content-filtering rule sets — what's allowed, blocked, or time-limited, and for whom. A policy is assigned to a **Group**, an individual user, or set as the district default.

- Supports an **on/off-campus split** — a policy can behave differently depending on whether the device is currently on the school network.
- Can be **bell-schedule-period aware** where period data has actually been entered (see Bell Schedule) — most districts haven't populated that yet, so most policies today are effectively always-on.
- Edits take effect at the DNS resolver almost immediately. There's no separate "publish" or "deploy" step.

**Safety Options** in the policy editor are enforced by the Chrome extension, including during lessons:

- **Force safe search on Google and Bing** locks searches to safe search. It's checked by default on every policy.
- **YouTube Restricted Mode** hides mature videos. It also applies when youtube.com is on an allow list, such as a lesson's allowed sites.
- **AI in Google Search** has three switches, all off by default. Google Search itself stays on.
  - **Block AI Overviews** opens searches in Google's "Web" results view, which shows links only. Quick answers (weather, calculator, definitions) go away as well.
  - **Block AI Mode** hides the AI Mode tab, and links to it open normal results instead.
  - **Block Google Lens** turns off searching with a picture.

The extension can't reach Chrome's own Lens and AI Mode buttons (address bar, New Tab page, side panel). Turn those off with the Chrome policies `AIModeSettings` = 1 and `SearchContentSharingSettings` = 1, in Google Admin for Chromebooks or your MDM for Macs.$kb$
WHERE slug = 'policies' AND md5(content) = 'd3e36597c30a6e1e241529a317cd5520';

UPDATE kb_articles SET content_version = '0.19.0', updated_at = NOW(), content =
  $kb$Auto-populates classes and rosters from Google Classroom, or your SIS via OneRoster, instead of building class lists by hand.

Run this whenever rosters actually change — semester start, schedule changes — rather than assuming it happens automatically unless you've specifically scheduled a recurring sync.

**Schools.** The **Schools** tab lists the district's schools with their student, staff and class counts. To set it up, add your schools from the suggestions below the list, which come from your Google OU tree, or click **+ Add school**.

- **Google OUs** — a school can list several OU prefixes, e.g. `/Students/High School` and `/Employees/High School`. Users in those OUs, or below them, belong to it.
- **OneRoster** — a sync imports the schools, each user's schools and each class's school. A school you already added under the same name is reused, not duplicated. If your OneRoster key can't read schools, the rest of the roster still syncs.
- **By hand** — add a school on a user's page (see **Users**), e.g. for staff who serve several buildings.
- **Classes** without a school from OneRoster or an admin get one automatically: the teacher's school if they have exactly one, otherwise the school most of the class's students belong to.

Memberships update when schools change, after Google and OneRoster syncs, and nightly. **Recompute now** does it right away. An archived school stays archived, even if OneRoster still lists it, until you restore it.$kb$
WHERE slug = 'roster-sync' AND md5(content) = '0823507c3ac675d633ca872f01b00d47';

UPDATE kb_articles SET content_version = '0.19.0', updated_at = NOW(), content =
  $kb$The full directory of every account in ClassGuard — students, teachers, admins, and superadmins.

Accounts are normally populated by your Google Workspace / Mosyle / roster integration (see **Roster Sync** and **Integrations**), not created by hand here. Click into a user for their detail page: role, assigned policy, and — for students — a **Generate Parent Report** button covering screen time and flagged safety events for a date range you choose.

The **School** column shows which school(s) each person belongs to, and the **All schools** menu filters the list by school. A user's page also shows where each school comes from: their Google OU, OneRoster, or added by an admin. Admins can add schools there by hand. Set up the schools themselves under **Roster Sync**, on the **Schools** tab.

Role changes and granular admin permissions are managed from **Roles & Permissions**, not from this page.$kb$
WHERE slug = 'users' AND md5(content) = '5cc5712a2a73c7bc3f3370f5f36e000a';

UPDATE kb_articles SET content_version = '0.19.0', updated_at = NOW(), content =
  $kb$Connect external systems — MDM, helpdesk, inventory, and IP management.

All credentials configured here live in the database and are editable from this UI, never in a `.env` file — specifically so they can be rotated by an admin without a deploy, and so a dedicated scoped service account can be swapped in over a personal one.

This is also where Google Workspace domain-wide delegation, Mosyle, and Snipe-IT are connected. Most device-facing features elsewhere (Lost Mode, the device matching behind Network Infra and Filter Bypass Alerts) depend on at least one of these being configured here first.

To keep Snipe-IT matched with Google Admin and Mosyle every night, see **Cross-System Sync**.$kb$
WHERE slug = 'integrations' AND md5(content) = 'bb75856dde388b738317e75cdc3bb9d3';

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'cross-system-sync', 'Cross-System Sync', 'System',
  $kb$Keeps Snipe-IT complete by comparing it every night with the devices in Google Admin and Mosyle. Connect those systems under **Integrations** first.

**What a run does.** The nightly job (2:30am) refreshes all three systems, then:
- **Adds missing devices to Snipe-IT**, but only ones in use: active in Google Admin or enrolled in Mosyle, and checked in within the last 60 days. Other missing devices are listed with the reason. A run adds at most 25 devices; more than that is flagged instead.
- **Picks the Snipe-IT model** that most existing assets with the same Google or Mosyle model already use, then tries an exact name match. A device with no match is listed, never filed under a default model.
- **Fills and corrects the AUP date** (Google's end-of-updates date) on Chromebook assets whose model has that field.
- **Writes the Snipe-IT asset tag to Google Admin's asset ID** when they differ, because Snipe-IT is treated as correct. The old value is logged. Mosyle tags are only filled when blank; differences are listed for review.

**Before the first nightly run.** Check the warnings at the top of the page and the settings, then click **Preview**. It shows what would change without changing anything. **Run now** does a real run. Both refresh all sources first.

**Settings** cover the status for new assets, the active window, the cap per run, the AUP field name, and on/off switches for adding devices, writing AUP dates and overwriting Google asset IDs.

**Reports.** Each run lists what it created, corrected and skipped, what needs review, and any errors. Superadmins get an email after a nightly run that changed something, hit an error or found something new to review, plus a digest on the 1st of each month.

**Good to know.**
- Writing to Google Admin needs a service account with the read/write `admin.directory.device.chromeos` scope. The page says so if it's missing.
- Archived Snipe-IT assets count as present, so their devices aren't added again. A serial number on more than one asset is skipped and listed.
- If a system can't be refreshed, that run makes no changes from it. Without fresh Snipe-IT data, nothing is changed.$kb$,
  ARRAY['/fleet/cross-sync'], '0.19.0'
) ON CONFLICT (slug) DO NOTHING;

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'mac-app', 'Mac App', 'System',
  $kb$ClassGuard for Mac is an app for student Macs that you download and manage from this page. This is a first version for test Macs only: it hasn't been tested on a real Mac yet.

**What it does today.**
- Covers the screen with setup steps until the student turns on macOS's Screen Recording permission, then goes away by itself. This is off by default.
- Checks in with your server about once a minute, so this page can list each Mac.

It doesn't send screens or app use to the server yet.

**Settings.** Macs pick up changes within about a minute.
- **Cover the screen until Screen Recording is on** — turns the setup screen on or off.
- **Staff unlock code** — pauses the setup screen on one Mac for an hour, even without Wi-Fi. It isn't shown again after you save it, so write it down.
- **School name** and **Server address** — leave these blank to use the school name from **Settings** and the domain from your TLS certificate. With two servers, use the name that points to the shared (VRRP) address. An IP address won't work, because Macs only connect to a trusted certificate.

**Install with an MDM.** Add the profile first, then the app package (or its link). The profile connects the Mac to your server and lets a standard user turn on the permission.

**Install by hand.** Download the installer on the Mac and run the command shown on the page from an administrator account. Don't double-click the app package: it has no server address in it, and macOS blocks it because Apple hasn't notarized it.

Keep the profile and installer private, because they contain the key your Macs use to connect. Download the profile again after changing the unlock code, so Macs that start up offline have the new one.

**Macs with ClassGuard** lists each Mac with its signed-in user, whether Screen Recording is on, whether it has the profile, its macOS and app versions, and when and from which address it was last online.

Admins with a custom role need the **Mac App** permission to open this page (see **Roles & Permissions**).$kb$,
  ARRAY['/fleet/mac-app'], '0.19.0'
) ON CONFLICT (slug) DO NOTHING;
