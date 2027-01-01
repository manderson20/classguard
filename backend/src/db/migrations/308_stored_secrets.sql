-- Stored passwords, tokens and keys are scrambled by services/storedSecrets.js once
-- every server can read them. Only help changes here.
UPDATE kb_articles SET content_version = '0.73.2', updated_at = NOW(), content = replace(content,
  $kb$- **External Integrations:** whether$kb$,
  $kb$- **Stored Passwords:** whether the passwords, tokens and keys you gave ClassGuard are scrambled in its database, so that a copy of the database doesn't show them. ClassGuard does this by itself. With several servers it starts once all of them are updated. If some can't be read, which happens when a database copy was loaded on a server with another `JWT_SECRET` in its `.env` file, the page lists the ones to enter again.
- **External Integrations:** whether$kb$)
WHERE slug = 'system-health' AND strpos(content, '**Stored Passwords:**') = 0;
