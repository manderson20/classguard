-- Button and label names in the help articles, now that the pages write them
-- in Title Case. Only the names themselves change, so edits a school made to
-- the rest of an article stay.
DO $do$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('backup-restore',       'Make one now',             'Make One Now'),
    ('bell-schedule',        'Device activity',          'Device Activity'),
    ('bell-schedule',        'Set time zone',            'Set Time Zone'),
    ('categories',           'Add a category',           'Add a Category'),
    ('dashboard',            'Check now',                'Check Now'),
    ('ha-cluster',           'Failover order',           'Failover Order'),
    ('impersonation-audit',  'View as this teacher',     'View as This Teacher'),
    ('impersonation-audit',  'Exit impersonation',       'Exit Impersonation'),
    ('import-websites',      'Add a category',           'Add a Category'),
    ('my-classes',           'In session',               'In Session'),
    ('my-classes',           'Sort by',                  'Sort By'),
    ('my-classes',           'School filtering only',    'School Filtering Only'),
    ('my-classes',           'List websites now',        'List Websites Now'),
    ('my-classes',           'Change when it ends',      'Change When It Ends'),
    ('my-classes',           'All classes',              'All Classes'),
    ('my-classes',           '+ Add students',           '+ Add Students'),
    ('my-classes',           'Off-task alerts',          'Off-Task Alerts'),
    ('my-classes',           'Student chat',             'Student Chat'),
    ('my-filters',           'Allow only these websites', 'Allow Only These Websites'),
    ('my-filters',           'Block these websites',     'Block These Websites'),
    ('my-filters',           'What students will get',   'What Students Will Get'),
    ('my-filters',           'Can use and copy',         'Can Use and Copy'),
    ('my-filters',           'Can also change it',       'Can Also Change It'),
    ('my-filters',           'Suggest as a school filter', 'Suggest as a School Filter'),
    ('my-filters',           'List websites now',        'List Websites Now'),
    ('safety-alerts',        'Review now',               'Review Now'),
    ('site-review',          'Blurred pictures',         'Blurred Pictures'),
    ('staff-analytics',      'Sort by',                  'Sort By'),
    ('staff-analytics',      'Device activity',          'Device Activity'),
    ('staff-override-codes', 'Lock and override history', 'Lock and Override History'),
    ('system-updates',       'Reload now',               'Reload Now'),
    ('unblock-requests',     'Blurred pictures',         'Blurred Pictures'),
    ('unblurred-pictures',   'Blurred pictures',         'Blurred Pictures'),
    ('users',                'All schools',              'All Schools'),
    ('users',                'On and off',               'On and Off'),
    ('users',                'Turn on',                  'Turn On'),
    ('users',                'Account types',            'Account Types'),
    ('users',                '+ Add type',               '+ Add Type')
  ) AS t(slug, was, now)
  LOOP
    UPDATE kb_articles
       SET content = replace(content, '**' || r.was || '**', '**' || r.now || '**'),
           content_version = '0.74.1', updated_at = NOW()
     WHERE slug = r.slug AND position('**' || r.was || '**' IN content) > 0;
  END LOOP;
END
$do$;

UPDATE kb_articles SET content_version = '0.74.1', updated_at = NOW(),
    content = replace(content, $kb$opens a screen for the projector, with$kb$, $kb$opens a screen for the classroom display screen, with$kb$)
WHERE slug = 'classpulse' AND position($kb$opens a screen for the projector, with$kb$ IN content) > 0;

UPDATE kb_articles SET content_version = '0.74.1', updated_at = NOW(),
    content = replace(content, $kb$teachers, admins, and superadmins.$kb$, $kb$teachers, admins and super admins.$kb$)
WHERE slug = 'users' AND position($kb$teachers, admins, and superadmins.$kb$ IN content) > 0;

-- Moved here from the Add User window.
UPDATE kb_articles SET content_version = '0.74.1', updated_at = NOW(), content = content || $kb$

**Adding someone by hand.** Use this for a test account, an emergency account for when Google sign-in is down, or a person without a school Google account. Only super admins can do it.

1. Click **+ Add Local User**.
2. Enter the name, the email address and a password of at least 10 characters.
3. Choose the account type and any extra roles, then click **Create User**.

The person signs in with that email address and password. The Google sync leaves the account on.$kb$
WHERE slug = 'users' AND position('**Adding someone by hand.**' IN content) = 0;
