-- Who sees stored passwords, and which computers reach the database (v0.67.2).
-- Only replaces text that ClassGuard shipped.
UPDATE kb_articles SET content_version = '0.67.2', updated_at = NOW(), content = replace(content,
  'and aren''t shown again after you save them.',
  'and only super admins can see them after that. Others who may change settings see that one is saved, can replace it, and enter it again when they change the address it is sent to.')
WHERE slug = 'integrations' AND strpos(content, 'only super admins can see them after that') = 0;

UPDATE kb_articles SET content_version = '0.67.2', updated_at = NOW(), content = replace(content,
  'The token works once, within 7 days.',
  'The token works once, within 7 days. The database only accepts servers of this cluster, so the new server may have to wait up to a minute until this one lets it in. Its setup command waits by itself.')
WHERE slug = 'ha-cluster' AND strpos(content, 'only accepts servers of this cluster') = 0;

UPDATE kb_articles SET content_version = '0.67.2', updated_at = NOW(), content = replace(content,
  'There is no way to recover the file without that passphrase.',
  'There is no way to recover the file without that passphrase. If someone other than a super admin makes it, it leaves out the keys that the servers share with each other, and restoring it keeps the keys the server has.')
WHERE slug = 'backup-restore' AND strpos(content, 'keys that the servers share with each other') = 0;
