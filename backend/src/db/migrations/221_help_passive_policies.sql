-- Help: Passive Mode results name the policies (v0.58.0). Only adds to shipped text.
UPDATE kb_articles SET content_version = '0.58.0', updated_at = NOW(), content =
  replace(content,
    '- **School network only** means only the DNS Network Policy would block the site, so it would open at home.',
    '- **Blocked by** lists every policy that would have blocked the site for the students who tried it, and the DNS Network Policy if it would too. Choose one at the top to see only its sites. **Blocklists (every device)** means a blocklist, which applies whatever the policy is. Results from before this was added show **Not recorded**.
- **School network only** means only the DNS Network Policy or a blocklist would block the site, so it would open at home.')
WHERE slug = 'passive-mode';
