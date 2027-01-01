-- Backup & Restore article: a restore puts the server's keys in place by itself. Does
-- nothing where the sentence was edited.
UPDATE kb_articles SET content_version = '0.74.1', updated_at = NOW(), content = replace(content,
  $kb$3. Run the commands the page shows on the server. They put back the keys that keep people signed in and Chromebooks connected.$kb$,
  $kb$3. Wait a minute or two. The server takes over the keys from the backup that keep people signed in and Chromebooks connected, and restarts. The page says when it's done. It also warns you if the backup doesn't have those keys, for example because someone who isn't a super admin made it.$kb$)
WHERE slug = 'backup-restore';
