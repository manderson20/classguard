-- The list of student Chromebooks and Macs that ClassGuard isn't working on.
-- Macs already report as themselves (mac_app_devices). A Chromebook does so with
-- the ID Google Admin knows it by, which Chrome gives an extension that the
-- school installed.
CREATE TABLE IF NOT EXISTS chrome_devices (
  device_id         TEXT PRIMARY KEY,            -- integration_devices.external_id of google_admin
  user_id           UUID REFERENCES users(id) ON DELETE SET NULL,
  extension_version TEXT,
  version_since     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  first_seen_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'unprotected-devices', 'Unprotected Devices', 'Device Fleet',
  $kb$Student Chromebooks and Macs that are in use while ClassGuard isn't working on them, and why. It compares what Google Admin and Mosyle say about each device with what ClassGuard hears from it.

**Chromebooks**
- **ClassGuard never seen:** students use it, but the ClassGuard extension has never checked in from it. Check in Google Admin that the extension is installed by force for that student's organizational unit.
- **Stopped checking in:** it was used after the last time the extension checked in.
- **Old version:** the extension is older than on your other Chromebooks, and has been for more than 3 days.

**Macs**
- **No ClassGuard app:** Mosyle manages it, but the app has never checked in.
- **Stopped checking in:** Mosyle heard from it at least 2 days after the app last did.
- **Old version:** the app is older than the one this server has.
- **Screen Recording off**, and **Location off** if you ask for Location in the Mac App settings.
- **Website filter off:** only when **Filter websites in every app** is on in the Mac App settings.

**Not used lately** means nobody saw the device for the number of days you choose. That is often a device in a drawer or in repair.

**Which devices count**
- Only devices of students. ClassGuard looks at who the device is assigned to, then at who last signed in to it, then at the Google organizational unit of the device.
- Devices of staff are left out, and so are Macs marked **Never cover** or belonging to someone in a Google organizational unit set to never lock.
- **Owner not known** lists devices ClassGuard can't place. Assign them in Mosyle or Google Admin.

**Good to know**
- Chromebooks can only be recognized from version 0.0.44 of the extension. ClassGuard starts judging them 3 days after the first one reports, so that the others have time to update. Until then they count as **not checked yet**.
- Chromebooks used only as a guest or with a personal account also show up here, because the extension doesn't run there.
- The list is as fresh as the last Google and Mosyle sync. Both run every night.
- While **Passive Mode** is on, ClassGuard blocks nothing anywhere. This page still shows whether it is working.

**Permission:** "Unprotected Devices" under Roles & Permissions.$kb$,
  ARRAY['/fleet/unprotected'], '0.65.0'
) ON CONFLICT (slug) DO NOTHING;
