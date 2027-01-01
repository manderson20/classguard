-- What happens when someone's email address changes (v0.56.6). Only where the
-- article still has the sentence ClassGuard shipped.
UPDATE kb_articles SET content_version = '0.56.6', updated_at = NOW(), content = replace(content,
  'Someone who isn''t in ClassGuard yet is also added the first time they sign in with Google.',
  'Someone who isn''t in ClassGuard yet is also added the first time they sign in with Google.

**When an email address changes in Google,** the person keeps their ClassGuard account, classes and history. If Google gives an old address to someone new, the new person gets their own account, and the address of the old account then starts with "former-". Accounts made in ClassGuard with a password aren''t turned off by the sync.')
WHERE slug = 'integrations'
  AND strpos(content, 'Someone who isn''t in ClassGuard yet is also added the first time they sign in with Google.') > 0
  AND strpos(content, 'When an email address changes in Google') = 0;
