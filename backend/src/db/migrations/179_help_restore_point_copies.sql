-- Help articles for copies of restore points on the other servers. Each
-- replaces one shipped sentence, and does nothing where it was edited.

UPDATE kb_articles SET content_version = '0.49.0', updated_at = NOW(), content = replace(replace(replace(content,
  $kb$**Restore points** are for going back on the same server. Each one$kb$,
  $kb$**Restore points** are for going back after an update, or when the primary server is lost. Each one$kb$),
  $kb$- They stay on the primary server and aren't a copy for when that server is lost. Use the encrypted backups below for that.$kb$,
  $kb$- They're made on the primary server. Every standby server then copies them, over an encrypted connection, and checks each copy. The page shows which servers have which ones. Deleting one deletes the copies too.
- Copying is slow on purpose, so it doesn't get in the way of anything else, and never holds up an update. A server that was off catches up by itself. A standby always keeps a tenth of its disk free, and the page says so when a copy doesn't fit.
- To be able to rebuild after losing every server, also download the encrypted backups below.$kb$),
  $kb$If the site doesn't load after an update, do it on the server$kb$,
  $kb$**If the primary server is lost,** the standby has the current data as well as its copies of the restore points. Sign in on the standby, make it the primary under **High Availability**, and wait a few minutes. That is often enough. If you also need to go back, its copies are listed here like any other restore point.

If the site doesn't load after an update, do it on the server$kb$)
WHERE slug = 'backup-restore';
