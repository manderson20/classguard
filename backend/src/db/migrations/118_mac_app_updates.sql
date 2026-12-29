-- The Mac app keeps itself up to date. See mac-app/README.md.
ALTER TABLE mac_app_config  ADD COLUMN IF NOT EXISTS auto_update  BOOLEAN NOT NULL DEFAULT true;
-- Why a Mac's last update didn't go in. NULL when nothing is wrong.
ALTER TABLE mac_app_devices ADD COLUMN IF NOT EXISTS update_error TEXT;

-- As in migration 107, only updated while it still has the text ClassGuard
-- shipped, so a school's edits are kept.
UPDATE kb_articles SET content_version = '0.29.0', updated_at = NOW(), content =
  $kb$ClassGuard for Mac is an app for student Macs that you download and manage from this page. This is a first version for test Macs only: it hasn't been tested on a real Mac yet.

**What it does today.**
- Covers the screen with setup steps until the student turns on macOS's Screen Recording permission, then goes away by itself. This is off by default.
- Checks in with your server about once a minute, so this page can list each Mac.
- Updates itself to match your server.

It doesn't send screens or app use to the server yet.

**Settings.** Macs pick up changes within about a minute.
- **Cover the screen until Screen Recording is on** — turns the setup screen on or off.
- **Keep the app up to date** — see **Updates** below. This is on by default.
- **Staff unlock code** — pauses the setup screen on one Mac for an hour, even without Wi-Fi. It isn't shown again after you save it, so write it down.
- **School name** and **Server address** — leave these blank to use the school name from **Settings** and the domain from your TLS certificate. With two servers, use the name that points to the shared (VRRP) address. An IP address won't work, because Macs only connect to a trusted certificate.

**Install with an MDM.** Add the profile first, then the app package (or its link). The profile connects the Mac to your server and lets a standard user turn on the permission.

**Install by hand.** Download the installer on the Mac and run the command shown on the page from an administrator account. Don't double-click the app package: it has no server address in it, and macOS blocks it because Apple hasn't notarized it.

**Updates.** The app ships inside ClassGuard. After you update the server, each Mac installs the matching version by itself, usually within an hour of being online. Nobody has to sign in as an administrator, and the setup screen doesn't come back.
- A Mac only installs a package signed by the same Apple developer as the copy it already has, and never goes back to an older version.
- If an update doesn't start properly, the Mac puts the earlier version back and tries again a day later. The list shows **Update failed** with the reason.
- To try a new version on a few Macs first, turn the setting off before you update the server, then install the new version on those Macs by hand or with your MDM.
- Versions before 0.3.0 can't update themselves. Install 0.3.0 or newer over them once.

In your MDM, install the package once. Don't set it to keep reinstalling an older copy.

Keep the profile and installer private, because they contain the key your Macs use to connect. Download the profile again after changing the unlock code, so Macs that start up offline have the new one.

**Macs with ClassGuard** lists each Mac with its signed-in user, whether Screen Recording is on, whether it has the profile, its macOS and app versions, whether an update is waiting or failed, and when and from which address it was last online.

Admins with a custom role need the **Mac App** permission to open this page (see **Roles & Permissions**).$kb$
WHERE slug = 'mac-app' AND md5(content) = 'e35b51a6b9c5abbd53397fcc410d248e';
