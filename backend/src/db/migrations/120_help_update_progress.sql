-- Help article for live progress and history pages on System Updates (v0.30.0).
-- As in migration 107, only updated while it still has its shipped text, so a
-- school's edits are kept.

UPDATE kb_articles SET content_version = '0.30.0', updated_at = NOW(), content = replace(replace(content,
  $kb$- When it's done, reload the page to get the new version of the admin site.$kb$,
  $kb$- When it's done, click **Reload to use it** to get the new version of the admin site.

**Progress.** While an update runs, a bar at the top of every page shows how far it is, so you can keep working. This page lists every server with its current step and how long it has been running. ClassGuard itself restarts during an update, so the site stops answering for a minute or two. Leave the page open: it keeps the last known progress and reconnects by itself. The page tells you if a server hasn't started or hasn't reported for a few minutes.

Click **Cancel** next to a server to stop an update that hasn't started, or before picking a different time.$kb$),
  $kb$**Update history** lists each server with its target version, scheduled time and status. Click **Cancel** there to stop an update that hasn't started, or before picking a different time.$kb$,
  $kb$**Update history** lists finished updates, newest first, 10 per page.$kb$)
WHERE slug = 'system-updates' AND md5(content) = '32fb01c47a3367ffff70a8ee2476326c';
