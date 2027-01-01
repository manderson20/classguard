-- What happens when someone's email address changes (v0.56.6). Only where the
-- article still has the sentence ClassGuard shipped.
UPDATE kb_articles SET content_version = '0.56.6', updated_at = NOW(), content = replace(content,
  'Someone who isn''t in ClassGuard yet is also added the first time they sign in with Google.',
  'Someone who isn''t in ClassGuard yet is also added the first time they sign in with Google.

**When an email address changes in Google,** the person keeps their ClassGuard account, classes and history. If Google gives an old address to someone new, the new person gets their own account, and the address of the old account then starts with "former-". Accounts made in ClassGuard with a password aren''t turned off by the sync.')
WHERE slug = 'integrations'
  AND strpos(content, 'Someone who isn''t in ClassGuard yet is also added the first time they sign in with Google.') > 0
  AND strpos(content, 'When an email address changes in Google') = 0;

-- "Sync users/groups" has the same stop as the nightly sync.
UPDATE kb_articles SET content_version = '0.56.6', updated_at = NOW(), content = replace(content,
  'If more than a quarter of the accounts seem to be gone, the nightly sync turns nobody off and shows a message here instead.',
  'If more than 20 accounts and 5% of the school seem to be gone, the sync turns nobody off and shows a message here instead. The message says which organizational units they were in. If they really left, click **Turn off ... accounts** under the message and confirm.')
WHERE slug = 'integrations'
  AND strpos(content, 'If more than a quarter of the accounts seem to be gone, the nightly sync turns nobody off and shows a message here instead.') > 0;
