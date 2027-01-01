INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'policy-map', 'Policy Map', 'Policies & Safety',
  $kb$Shows every filtering policy on your Google OU (organizational unit) tree, and where each rule comes from. While **Policy Inheritance** is off, the map shows how the policies will work together once you turn it on.

**Organizational Units**

The District policy is at the top, and the OUs from Google are below it. Each row shows the policy assigned there and what it changes. **Inherits Everything** means that no policy is assigned to that OU, so it gets what the levels above set.

Choose an OU to see what its students get:
- **Set Here** marks what the OU's own policy sets. Everything else names the policy it comes from.
- A lock means that the District policy blocks it, so no lower level can open it.
- If a policy for only **At School** or **Away From School** exists, choose the location as well.

OUs without students are hidden until you choose **Show OUs Without Students**.

**To let a lower level open something the District policy blocks**

1. Choose the District policy on the map.
2. Click **Move Down** beside the category, website or blocklist.
3. Choose the policy that blocks it from now on, such as the one for the Students OU.

It stays blocked for everyone that policy reaches, and the policies below it can allow it. It opens for students that policy doesn't reach. Categories marked **Always Blocked** can't be moved. This needs the **Policies** permission (Edit).

**Groups and Students**

Lists the groups and single students with a policy of their own. With inheritance on, a group with a higher priority wins over one with a lower priority.

**Check a Student**

Shows whether a website would open, without opening it.

1. Under **Check For**, choose a student, one policy by itself, or the school network (any device, without a student).
2. For a student, choose the location. Away from school only Chrome filters, because the device doesn't use the school's DNS.
3. Enter the website and click **Check**.

With inheritance on, **Levels, From the Top Down** shows what each policy says about the website and which one decides. **Every Step Checked** lists each check in order, including a teacher's class filter, the Penalty Box and approved unblock requests. The check covers whole websites. YouTube videos and Safe Search aren't part of it.

**Inheritance**

Shows what would change for your students, and turns Policy Inheritance on or off. It has its own permission. See **Policy Inheritance** in the Help Center.$kb$,
  ARRAY['/admin/policy-map'], '0.71.0')
ON CONFLICT (slug) DO NOTHING;

-- The Filter Simulator is the map's Check a Student tab now. An article that a
-- school changed stays, with a note.
DELETE FROM kb_articles WHERE slug = 'policy-simulator' AND content LIKE 'Shows whether ClassGuard would block a website, and why, without opening it.%Choose **Resolve automatically**%aren''t part of the test.%';
UPDATE kb_articles SET content = 'The Filter Simulator is now the **Check a Student** tab of the **Policy Map**.' || E'\n\n' || content, updated_at = NOW()
WHERE slug = 'policy-simulator';

UPDATE kb_articles SET content_version = '0.71.0', updated_at = NOW(), page_paths = '{}',
  content = replace(replace(replace(replace(content,
    '**District default policy**', '**District Default Policy**'),
    'for **On-Campus only** or **Off-Campus only**', 'for **On-Campus Only** or **Off-Campus Only**'),
    'So put a block in the District policy only if no student may ever open it. A block that some schools may loosen belongs in the policy for the Students OU.',
    'So put a block in the District policy only if no student may ever open it. A block that some schools may loosen belongs in the policy for the Students OU. To move one there, choose the District policy on the **Policy Map** and click **Move Down**.'),
    '**Before you turn it on**' || E'\n\n' || 'The preview puts',
    '**In the policy editor**' || E'\n\n' ||
    'Each setting, category and blocklist shows whether it is inherited and which policy it comes from. Choose **Set Here**, **Block** or **Allow** to change it for this level, and **Inherit** to follow the level above again. A new policy starts with everything on **Inherit**. **Looser Than** marks a setting that is less strict than the level above. If a policy is assigned in more than one place, choose at the top which place to show.' || E'\n\n' ||
    '**Before you turn it on**' || E'\n\n' || 'The preview is the **Inheritance** tab of the **Policy Map**. It puts')
WHERE slug = 'policy-inheritance' AND content LIKE '%marked **District default policy**.%';

UPDATE kb_articles SET content_version = '0.71.0', updated_at = NOW(),
  content = replace(replace(replace(replace(replace(content,
    'To see what a student gets, open them from **Users** or use the **Filter Simulator**.', 'To see what a student gets, use **Check a Student** on the **Policy Map**.'),
    '**Allow / Block:** websites to allow or block.', '**Websites:** websites to allow or block.'),
    '**Categories:** block, allow or monitor whole categories.', '**Categories:** block or allow whole categories.'),
    'Choose **On-Campus only** or **Off-Campus only**', 'Choose **On-Campus Only** or **Off-Campus Only**'),
    '**Force safe search on Google and Bing** locks', '**Force Safe Search on Google and Bing** locks')
WHERE slug = 'policies';
UPDATE kb_articles SET content = replace(replace(content, '**Allowlist-only mode** blocks everything except the sites you list', '**Block by Default** blocks everything except the sites you list'), 'Turn on **Only allow school Google accounts**', 'Turn on **Only Allow School Google Accounts**') WHERE slug = 'policies';
UPDATE kb_articles SET content = replace(content, '**Allow / Block** tab', '**Websites** tab') WHERE slug IN ('unblock-requests', 'blocklists');
