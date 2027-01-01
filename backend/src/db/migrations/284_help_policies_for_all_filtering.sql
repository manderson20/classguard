-- Help for policies that hold the District Allow List and Google managed bookmarks
-- and apply to networks. Each part does nothing where its text was edited.
UPDATE kb_articles SET content_version = '0.72.0', updated_at = NOW(),
  content = regexp_replace(content, '- \*\*Global Allowlist:\*\*[^\n]*\n', '')
WHERE slug = 'ai-classifier' AND content LIKE '%- **Global Allowlist:** websites that always open%';

UPDATE kb_articles SET content_version = '0.72.0', updated_at = NOW(),
  content = replace(replace(replace(replace(replace(replace(content,
    'ClassGuard filters students. Staff and other devices on the school network only get the **DNS Network Policy**, described below.',
    'First build a policy, then apply it: to Google OUs, groups and students, which the Chrome extension filters, and to networks, which DNS filters. Staff and guests are filtered only by the network they use.'),
    '- **Websites:** websites to allow or block.', '- **Websites:** everything that blocks or allows websites in this policy, described below.'),
    '- **Blocklists:** which downloaded lists this policy uses. This counts only while **Policy Inheritance** is on. While it is off, every active list applies to everyone.' || E'\n', ''),
    '- **Assignments:** who gets the policy.', '- **Applied To:** who gets the policy.'),
    '**DNS Subnet** covers devices without the extension on one network, such as iPads.', '**All School Networks** covers every device that uses the school''s DNS. **One Network** covers the devices on one network from **IP Address Management**, such as the staff Wi-Fi.'),
    '**DNS Network Policy.** One policy can be the minimum for every device on the school network, including staff and guests. A student''s own policy can add to it, but can''t open what it blocks.',
    '**Blocked and Allowed on the Websites tab**' || E'\n\n' ||
    '- **Downloaded Blocklist:** a list from the **Blocklists** page. Add one with **+ Add Blocklist or Websites**. This counts only while **Policy Inheritance** is on. While it is off, every active list applies to everyone.' || E'\n' ||
    '- **Websites Typed In:** your own websites. Type or paste one or many.' || E'\n' ||
    '- **District Allow List:** websites that open at every level. Change it in the District policy. **Stays Open in Lessons** also keeps a website open in a class that allows only some websites, and on the school network during Penalty Box. Use it for websites every class needs, such as your learning platform. This was the **Global Allowlist** of the AI Classifier.' || E'\n' ||
    '- **Google Managed Bookmarks:** the bookmarks students get in Google Admin. See **Google Managed Bookmarks** in the Help Center.' || E'\n\n' ||
    '**Networks.** With **Policy Inheritance** on, a device gets the District policy, then the policy for **All School Networks**, then the ones for its own network. What the District policy blocks is blocked for staff and guests too. To block something for students only, set it in the policy of the Students OU. While inheritance is off, a device gets only the closest of these policies.' || E'\n\n' ||
    'A student at school is filtered by both the network and their own policy. Their own policy can''t open what the network blocks.')
WHERE slug = 'policies' AND content LIKE '%- **Assignments:** who gets the policy.%';

UPDATE kb_articles SET content_version = '0.72.0', updated_at = NOW(),
  content = replace(replace(replace(content,
    'The **Global Allowlist** (AI Classifier page) counts as allowed in the District policy.', 'The **District Allow List** counts as allowed in the District policy.'),
    'At one level, a policy for', 'On the school network there is a second set of levels, for every device: the **District policy**, the policy for **All School Networks**, and the policy for the device''s own network. A smaller network wins over the one around it.' || E'\n\n' || 'At one level, a policy for'),
    '- The **DNS Network Policy** still covers every device on the school network, and staff. It uses its own blocklists and the District policy''s.',
    '- A student at school is filtered twice: by DNS with the levels of the network, and by Chrome with the levels of the student. A website must be open in both. This includes the policy of the one network the student is on, so a stricter network is stricter for students too.')
WHERE slug = 'policy-inheritance' AND content LIKE '%The **Global Allowlist** (AI Classifier page)%';

UPDATE kb_articles SET content_version = '0.72.0', updated_at = NOW(),
  content = replace(replace(replace(replace(content,
    'Shows every filtering policy on your Google OU (organizational unit) tree, and where each rule comes from.', 'Shows every filtering policy, where it applies, and where each rule comes from.'),
    '**Organizational Units**' || E'\n\n', '**Everything**' || E'\n\n' ||
    'The District policy is at the top and splits in two. **Networks** are filtered by DNS, for every device, staff and guests included. **Google Organizational Units** are filtered by the Chrome extension, for students, at school and at home. Click a row to see what applies there.' || E'\n\n' ||
    '**Networks**' || E'\n\n' || 'Lists the networks from **IP Address Management**, each under the one that holds it. A network without a policy gets what the levels above it set.' || E'\n\n' ||
    '**Organizational Units**' || E'\n\n'),
    '**Check a Student**', '**Check**'),
    'or the school network (any device, without a student).', 'or the school network. For the network you can enter a device''s address, such as 10.0.20.15, to check the policies of its own network.')
WHERE slug = 'policy-map' AND content LIKE '%**Check a Student**%';

UPDATE kb_articles SET content = replace(replace(content, '**Check a Student** on the **Policy Map**', '**Check** on the **Policy Map**'), 'on the school network for the DNS Network Policy and in Chrome for everyone else with the policy', 'by DNS where the policy is applied to a network, and in Chrome where it is applied to students') WHERE slug = 'policies';
UPDATE kb_articles SET content = replace(content, '**Check a Student** tab', '**Check** tab') WHERE slug = 'policy-simulator';
UPDATE kb_articles SET content = replace(content, 'on its **Blocklists** tab', 'on its **Websites** tab') WHERE slug = 'blocklists';
UPDATE kb_articles SET content = replace(content, 'go to its **Assignments** tab', 'go to its **Applied To** tab') WHERE slug = 'groups';
UPDATE kb_articles SET content = replace(content, 'a policy chosen as the DNS Network Policy', 'the policy for **All School Networks**') WHERE slug = 'unblock-requests';
UPDATE kb_articles SET content = replace(content, 'the DNS Network Policy', 'the policy for all school networks') WHERE slug = 'passive-mode';
UPDATE kb_articles SET content = replace(replace(replace(content,
    'The **DNS Network Policy** covers every device', 'The policy for **All School Networks** covers every device'),
    'filtered only by the DNS Network Policy', 'filtered only by the network they use'),
    'by the DNS Network Policy', 'by the network''s policy')
WHERE slug = 'import-websites';

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'google-managed-bookmarks', 'Google Managed Bookmarks', 'Policies & Safety',
  $kb$Lets a policy open the websites you bookmark for students in Google Admin, so you don't type them twice. It works while **Policy Inheritance** is on.

**Turn it on**

1. Open the policy, such as the one for the Students OU (organizational unit), and go to **Websites**.
2. Click **Edit** beside **Google Managed Bookmarks** and choose **On**. ClassGuard reads the bookmarks from Google the first time.
3. Levels below follow it. Choose **Off** in a lower policy to leave it out there.

ClassGuard reads the bookmarks again with every Google sync, which also runs every night. To get a change in Google Admin at once, click **Sync Now**. If Google refuses, the page lists what to do in Google, and the last copy stays in use.

**What opens**
- Each student gets the bookmarks of their own OU, as in Google Admin. Bookmarks for staff OUs open nothing for students.
- A bookmark to a home page opens the whole website. A bookmark to another page opens only that page and the pages under it.
- Bookmarks set for a Google group are not read.

**What still wins**
- What the District policy blocks stays blocked.
- A lower level that blocks the website itself wins over a bookmark from above.
- A class that allows only some websites, and Penalty Box, stay as strict as before.
- At school, the website must also be open on the school network. If the network's policy blocks it, allow it there as well.$kb$,
  '{}', '0.72.0')
ON CONFLICT (slug) DO NOTHING;
