-- Who sees the safety banners, what the parent report lists, and allowlist-only
-- policies in Chrome. Only replaces the shipped sentences.
UPDATE kb_articles SET content_version = '0.57.1', updated_at = NOW(), content = replace(content,
  '- Every staff member who is signed in sees a red banner.',
  '- Signed-in staff whose role includes **Screenshots** see a red banner. **Review now** opens that page.')
WHERE slug = 'safety-alerts' AND strpos(content, '- Every staff member who is signed in sees a red banner.') > 0;

UPDATE kb_articles SET content_version = '0.57.1', updated_at = NOW(), content = replace(content,
  'signed-in staff see a banner,',
  'signed-in staff whose role includes **Safety Alerts** see a banner,')
WHERE slug = 'filter-bypass' AND strpos(content, 'signed-in staff see a banner,') > 0;

UPDATE kb_articles SET content_version = '0.57.1', updated_at = NOW(), content = replace(content,
  'It covers screen time and flagged safety events, and leaves out browsing history and screenshots.',
  'It covers screen time and web pages flagged with a risk score of 60 or more, unless staff dismissed them. It leaves out browsing history, screenshots and AI chats.')
WHERE slug = 'screen-time' AND strpos(content, 'It covers screen time and flagged safety events, and leaves out') > 0;

UPDATE kb_articles SET content_version = '0.57.1', updated_at = NOW(), content = replace(content,
  '**Allowlist-only mode** blocks everything except the sites you list.',
  '**Allowlist-only mode** blocks everything except the sites you list, on the school network for the DNS Network Policy and in Chrome for everyone else with the policy. Sites the school always allows, Google sign-in and ClassGuard itself stay open. In Chrome, an allowed page can still load its pictures and scripts from other sites.')
WHERE slug = 'policies' AND strpos(content, '**Allowlist-only mode** blocks everything except the sites you list.') > 0;
