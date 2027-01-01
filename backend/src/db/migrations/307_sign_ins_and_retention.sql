-- Sign-ins from before this moment are over. See services/signIns.js.
ALTER TABLE users ADD COLUMN IF NOT EXISTS signed_out_at TIMESTAMPTZ;

-- Screenshots and chat files used to be kept forever, and are now kept for a
-- year unless the school chooses otherwise. See services/evidenceRetention.js.
-- The first cleanup waits 7 days, so that there is time to choose.
INSERT INTO settings (key, value, updated_at)
VALUES ('evidence_cleanup_from', to_char((NOW() + INTERVAL '7 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), NOW())
ON CONFLICT (key) DO NOTHING;
CREATE INDEX IF NOT EXISTS chat_messages_attachment_path ON chat_messages (attachment_path) WHERE attachment_path IS NOT NULL;

-- OneRoster checks the certificate of the student information system,
-- unless someone turns it off for a source. See services/tlsCheck.js.
ALTER TABLE oneroster_sources ADD COLUMN IF NOT EXISTS verify_ssl BOOLEAN NOT NULL DEFAULT TRUE;

-- Help. Each sentence is replaced only where it still stands as shipped.
UPDATE kb_articles SET content_version = '0.73.1', updated_at = NOW(), content = replace(replace(content,
  $kb$- **Communications:** the mail server$kb$,
  $kb$- **Sign-In:** whether everyone with a password can use it, or only one emergency account, so that everyone else signs in with Google and its 2-Step Verification. Only super admins see it. Turning it on asks for the emergency account's password, to prove that it works. If that account is turned off later, passwords work for everyone who has one again, so nobody is locked out.
- **Communications:** the mail server$kb$),
  $kb$  - **Data Retention:**$kb$,
  $kb$  - **Screenshots and Chat Files:** how long both are kept, from 90 days to forever. It's one year unless you change it. An alert that nobody finished reviewing stays, however old. Scheduled screenshot backups are files of their own and keep their copies.
  - **Data Retention:**$kb$)
WHERE slug = 'settings';

UPDATE kb_articles SET content_version = '0.73.1', updated_at = NOW(), content = replace(content,
  $kb$- **External Integrations:** whether$kb$,
  $kb$- **Ubuntu Security Updates:** whether each server installs Ubuntu's security updates by itself, when that last ran, and whether a restart is waiting. Ubuntu doesn't restart a server by itself, and some updates only work after a restart. Restart one server at a time. Updated every hour.
- **External Integrations:** whether$kb$)
WHERE slug = 'system-health';

UPDATE kb_articles SET content_version = '0.73.1', updated_at = NOW(), content = content || $kb$

**How long they're kept.** One year, unless your school chose another time under **Settings**, on the **DNS & Retention** tab. Alerts that are still open stay until someone resolves or dismisses them.$kb$
WHERE slug = 'screenshots' AND strpos(content, 'How long they''re kept') = 0;

UPDATE kb_articles SET content_version = '0.73.1', updated_at = NOW(), content = content || $kb$

Attached files are deleted after one year, unless your school chose another time under **Settings**, on the **DNS & Retention** tab. The message stays and says that a file was there.$kb$
WHERE slug = 'chat-audit' AND strpos(content, 'Attached files are deleted') = 0;

UPDATE kb_articles SET content_version = '0.73.1', updated_at = NOW(), content = content || $kb$

**Signing out.** Signing out of ClassGuard ends your sign-in on all your devices, and so does a new password. Use it when you left a computer signed in somewhere.$kb$
WHERE slug = 'users' AND strpos(content, '**Signing out.**') = 0;

UPDATE kb_articles SET content_version = '0.73.1', updated_at = NOW(), content = replace(content,
  $kb$click **Test**, then **Sync Now**.$kb$,
  $kb$click **Test**, then **Sync Now**. ClassGuard checks the certificate of your SIS, so that the key and the roster go to nobody else. If a sync stops because of the certificate, ask the SIS provider to fix it. Only for a server of your own with a certificate it made itself, turn off **Check the certificate** in the source.$kb$)
WHERE slug = 'roster-sync';

UPDATE kb_articles SET content_version = '0.73.1', updated_at = NOW(), content = replace(content,
  $kb$and **Sync Now** does it right away.$kb$,
  $kb$and **Sync Now** does it right away. **Check the certificate** is on **Automatic**: many controllers come with a certificate they made themselves, which nobody can check, but once yours has a real one, ClassGuard insists on it from then on.$kb$)
WHERE slug = 'network-infra';
