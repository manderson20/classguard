-- Help article for "Copies on Other Servers" and the Restore button on Backup & Restore. Does nothing
-- where the sentences were edited.
UPDATE kb_articles SET content_version = '0.56.0', updated_at = NOW(), content = replace(replace(replace(content,
  $kb$The page shows which servers have which ones. Deleting one$kb$,
  $kb$**Copies on Other Servers** shows for each server whether it's up to date, when it last checked and what is wrong if it isn't. Deleting one$kb$),
  $kb$- To be able to rebuild after losing every server, also download the encrypted backups below.$kb$,
  $kb$- The scheduled encrypted backups below aren't copied to other servers. To be able to rebuild after losing every server, download them too.$kb$),
  $kb$1. Click **Go back to this** next to a restore point and type RESTORE.$kb$,
  $kb$1. Click **Restore** next to a restore point and type RESTORE.$kb$)
WHERE slug = 'backup-restore';
