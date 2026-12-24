-- Help articles for the System Updates page, split out of HA Cluster in v0.20.0.
-- As in migration 107, an article is only updated while it still has its seeded
-- text (compared by md5), so a school's own edits are never replaced.

UPDATE kb_articles SET content_version = '0.20.0', updated_at = NOW(), content =
  $kb$Multi-server cluster management — node list, VRRP role (MASTER/BACKUP), the shared floating IP, and database replication lag. To install a new ClassGuard version, see **System Updates**.

Failover uses `nopreempt`: once a backup node takes MASTER during a failover, a returning primary does **not** automatically reclaim the role just because it has a higher priority. Reclaiming MASTER requires an uncontested election window, not merely being back online — this was the cause of a real ~15-minute VIP role-flip incident, not a bug.$kb$
WHERE slug = 'ha-cluster' AND md5(content) = '27f289fdd36f73b6ac80e9a0ef94d3d4';

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'system-updates', 'System Updates', 'System',
  $kb$Shows which version of ClassGuard is installed and whether a newer one is available, and lets you choose when to install it.

**Install an update.** When a new version is available, the page shows what changed. Pick a date and time under **Schedule for**, then click **Schedule Update**. Only superadmins can schedule or cancel an update.

- The update goes to every active server. With a single server, that's just this one. With several, one schedule covers the whole cluster.
- Each server starts within about a minute of the scheduled time. It restarts its services, so DNS lookups on that server stop for a few seconds.
- When it's done, reload the page to get the new version of the admin site.

**Update history** lists each server with its target version, scheduled time and status. Click **Cancel** there to stop an update that hasn't started, or before picking a different time.

To see which version each server in a cluster is running, open **HA Cluster**.$kb$,
  ARRAY['/admin/system-updates'], '0.20.0'
) ON CONFLICT (slug) DO NOTHING;
