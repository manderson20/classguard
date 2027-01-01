INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'policy-inheritance', 'Policy Inheritance', 'Policies & Safety',
  $kb$Policies can inherit from each other, like settings in Google Admin. Each level takes everything from the levels above it and changes only what is set there. It is off until you turn it on. While it's off, a student gets only the one policy closest to them.

**The levels, from the top down**

1. The **District policy**: the policy marked **District default policy**.
2. Every Google OU (organizational unit) on the way to the student, from the top.
3. The student's groups, including **Filter Groups**. A higher priority wins. If two groups have the same priority, the stricter one wins.
4. A policy assigned to that student.

At one level, a policy for **On-Campus only** or **Off-Campus only** is added on top of the one for everywhere.

**What wins**

1. What the District policy blocks stays blocked for everyone below it. This covers its websites, page addresses, categories and blocklists, and the always-blocked categories.
2. A rule for a website beats a rule for its category.
3. The level closest to the student wins.
4. At the same level, the more exact address wins. If `google.com` is allowed and `sites.google.com` is blocked, `sites.google.com` stays blocked. For page addresses, an allowed one wins at the same level.

A website allowed in the District policy opens even if its category or a blocklist would block it, unless a lower level blocks that website. The **Global Allowlist** (AI Classifier page) counts as allowed in the District policy. So put a block in the District policy only if no student may ever open it. A block that some schools may loosen belongs in the policy for the Students OU.

**How each part inherits**
- **Websites, page addresses and categories:** one by one. A lower level adds its own or reverses one from above.
- **Blocklists:** a lower level can add lists, not remove any. When you first turn inheritance on, every active blocklist is added to the District policy. A new blocklist is added there too.
- **Allowlist-only mode, Safety Options and the other settings:** each one follows the level above until it is set lower down. A lower level can also loosen them.

**Before you turn it on**

The preview puts students with the same policies in one group. **Show Details** lists what would change for them and which policy causes it. **Check Websites They Visited** compares the websites those students opened in the last 30 days, without names. Nothing changes until you choose **Turn On**.

Every Chromebook should have a ClassGuard extension of at least version 0.0.47 first. With an older one, a blocked part of an allowed website can still open.

Settings that already match the level above start to follow it, so they change nothing that day. Turning inheritance off brings back the closest policy, and every active blocklist applies to everyone again.

**What stays separate**
- The **DNS Network Policy** still covers every device on the school network, and staff. It uses its own blocklists and the District policy's.
- A teacher's class filter adds limits and can't open what a policy blocks.
- To open one website that the District policy blocks, approve an unblock request or give an override code. Categories that must be blocked by law stay closed.

Seeing the preview and turning inheritance on have their own permission, **Policy Inheritance**.$kb$,
  ARRAY['/admin/policy-inheritance'], '0.70.0')
ON CONFLICT (slug) DO NOTHING;

-- Only where the shipped text is still there.
UPDATE kb_articles SET content_version = '0.70.0', updated_at = NOW(),
  content = replace(replace(content,
    '**Which policy a student gets.** The first match wins:', '**Which policy a student gets.** With **Policy Inheritance** on, all of these add up. While it is off, the first match wins:'),
    '- **Blocklists:** which downloaded lists this policy uses.', '- **Blocklists:** which downloaded lists this policy uses. This counts only while **Policy Inheritance** is on. While it is off, every active list applies to everyone.')
WHERE slug = 'policies' AND content LIKE '%**Which policy a student gets.** The first match wins:%';
