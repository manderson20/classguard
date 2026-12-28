-- Help article for the "Update now" button added in v0.23.0. As in migration 107,
-- only updated while it still has its seeded text, so a school's edits are kept.

UPDATE kb_articles SET content_version = '0.23.0', updated_at = NOW(), content =
  $kb$Shows which version of ClassGuard is installed and whether a newer one is available, and lets you choose when to install it.

**Install an update.** When a new version is available, the page shows what changed. Then either:

- **Install it later:** pick a date and time under **Schedule for** and click **Schedule Update**.
- **Install it right away:** click **Update now** and confirm. This also works for an update that's scheduled but hasn't started.

Only superadmins can start, schedule or cancel an update.

**What happens.**

- The update goes to every active server. With a single server, that's just this one. With several, one schedule covers the whole cluster.
- Each server starts within about a minute of the scheduled time, or of clicking **Update now**. It restarts its services, so DNS lookups on that server stop for a few seconds.
- When it's done, reload the page to get the new version of the admin site.

**Update history** lists each server with its target version, scheduled time and status. Click **Cancel** there to stop an update that hasn't started, or before picking a different time.

To see which version each server in a cluster is running, open **HA Cluster**.$kb$
WHERE slug = 'system-updates' AND md5(content) = 'bb352c6486c6ec09827bc371471bb716';
