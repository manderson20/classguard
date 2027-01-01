-- Button and label names in the help articles, now that the pages write them
-- in Title Case. Only the names themselves change, so edits a school made to
-- the rest of an article stay.
DO $do$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('ai-chats', 'No concern', 'No Concern'),
    ('ai-chats', 'Follow up', 'Follow Up'),
    ('ai-classifier', 'Classify a domain', 'Classify a Domain'),
    ('import-websites', 'Ready to import', 'Ready to Import'),
    ('import-websites', 'Needs your check', 'Needs Your Check'),
    ('import-websites', 'Use this category', 'Use This Category'),
    ('import-websites', 'Look up sites', 'Look Up Sites'),
    ('import-websites', 'Skip this site', 'Skip This Site'),
    ('import-websites', 'Already categorized', 'Already Categorized'),
    ('import-websites', 'Start over', 'Start Over'),
    ('import-websites', 'Past imports', 'Past Imports'),
    ('site-review', 'Needs review', 'Needs Review'),
    ('site-review', 'Allow and stop blurring', 'Allow and Stop Blurring'),
    ('unblurred-pictures', 'Blur again', 'Blur Again'),
    ('passive-mode', 'Not recorded', 'Not Recorded'),
    ('passive-mode', 'How long', 'How Long'),
    ('passive-mode', 'Change end time', 'Change End Time'),
    ('passive-mode', 'What would be blocked', 'What Would Be Blocked'),
    ('passive-mode', 'Pages students opened', 'Pages Students Opened'),
    ('passive-mode', 'Blocked by', 'Blocked By'),
    ('passive-mode', 'Network lookups', 'Network Lookups'),
    ('passive-mode', 'Mac apps', 'Mac Apps'),
    ('passive-mode', 'Compare with another filter', 'Compare with Another Filter'),
    ('passive-mode', 'Only the other filter', 'Only the Other Filter'),
    ('categories', 'Sync now', 'Sync Now'),
    ('unblock-requests', 'Open now', 'Open Now'),
    ('screenshots', 'Start review', 'Start Review'),
    ('screenshots', 'Mark resolved', 'Mark Resolved'),
    ('cross-system-sync', 'Run now', 'Run Now'),
    ('lost-mode', 'Cover the screen until Location is on', 'Cover the Screen Until Location Is On'),
    ('mac-app', 'Cover the screen until Screen Recording is on', 'Cover the Screen Until Screen Recording Is On'),
    ('mac-app', 'Cover the screen until Location is on', 'Cover the Screen Until Location Is On'),
    ('mac-app', 'Finding lost Macs', 'Finding Lost Macs'),
    ('mac-app', 'Close browsers other than Google Chrome', 'Close Browsers Other Than Google Chrome'),
    ('mac-app', 'Filter websites in every app', 'Filter Websites in Every App'),
    ('mac-app', 'App use', 'App Use'),
    ('mac-app', 'Keep the app up to date', 'Keep the App Up to Date'),
    ('mac-app', 'School name', 'School Name'),
    ('mac-app', 'Server address', 'Server Address'),
    ('mac-app', 'Never cover', 'Never Cover'),
    ('mac-app', 'Also cover Macs while an administrator is signed in', 'Also Cover Macs While an Administrator Is Signed In'),
    ('mac-app', 'Update all now', 'Update All Now'),
    ('mac-app', 'Waiting for a restart', 'Waiting for a Restart'),
    ('mac-app', 'Update failed', 'Update Failed'),
    ('mac-app', 'Allow new key', 'Allow New Key'),
    ('pc-app', 'Never lock', 'Never Lock'),
    ('pc-app', 'Close browsers other than Google Chrome', 'Close Browsers Other Than Google Chrome'),
    ('pc-app', 'App use', 'App Use'),
    ('pc-app', 'Keep the app up to date', 'Keep the App Up to Date'),
    ('pc-app', 'Allow new key', 'Allow New Key'),
    ('staff-override-codes', 'Make my code', 'Make My Code'),
    ('staff-override-codes', 'Make a new code', 'Make a New Code'),
    ('staff-override-codes', 'Turn off', 'Turn Off'),
    ('unprotected-devices', 'Screen Recording off', 'Screen Recording Off'),
    ('unprotected-devices', 'Location off', 'Location Off'),
    ('unprotected-devices', 'Filter websites in every app', 'Filter Websites in Every App'),
    ('unprotected-devices', 'Not used lately', 'Not Used Lately'),
    ('unprotected-devices', 'Never cover', 'Never Cover'),
    ('device-fleet', 'Model estimate', 'Model Estimate'),
    ('my-classes', 'Never cover', 'Never Cover'),
    ('backup-restore', 'Send copies', 'Send Copies'),
    ('backup-restore', 'Key made by ClassGuard', 'Key Made by ClassGuard'),
    ('mac-app-use', 'School hours only', 'School Hours Only'),
    ('categories', 'Default block', 'Default Block'),
    ('categories', 'Import website list', 'Import Website List'),
    ('pc-app', 'Also recognize students by their sign-in name', 'Also Recognize Students by Their Sign-In Name'),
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
           content_version = '0.74.3', updated_at = NOW()
     WHERE slug = r.slug AND position('**' || r.was || '**' IN content) > 0;
  END LOOP;
END
$do$;

UPDATE kb_articles SET content_version = '0.74.3', updated_at = NOW(),
    content = replace(content, $kb$opens a screen for the projector, with$kb$, $kb$opens a screen for the classroom display screen, with$kb$)
WHERE slug = 'classpulse' AND position($kb$opens a screen for the projector, with$kb$ IN content) > 0;

UPDATE kb_articles SET content_version = '0.74.3', updated_at = NOW(),
    content = replace(content, $kb$teachers, admins, and superadmins.$kb$, $kb$teachers, admins and super admins.$kb$)
WHERE slug = 'users' AND position($kb$teachers, admins, and superadmins.$kb$ IN content) > 0;

-- Moved here from the Add User window.
UPDATE kb_articles SET content_version = '0.74.3', updated_at = NOW(), content = content || $kb$

**Adding someone by hand.** Use this for a test account, an emergency account for when Google sign-in is down, or a person without a school Google account. Only super admins can do it.

1. Click **+ Add Local User**.
2. Enter the name, the email address and a password of at least 10 characters.
3. Choose the account type and any extra roles, then click **Create User**.

The person signs in with that email address and password. The Google sync leaves the account on.$kb$
WHERE slug = 'users' AND position('**Adding someone by hand.**' IN content) = 0;

-- Moved here from Chromebooks and Apple Devices.
UPDATE kb_articles SET content_version = '0.74.3', updated_at = NOW(), content = content || $kb$

**Chromebook update dates**
- **Live from Google** is read from the device's own record, so it is exact.
- **Model Estimate** comes from Google's list of models. Run a Google Admin sync under **Cross-System Sync** to get the exact date.
- **License Required** means the model only has the longer date with a Chrome Education or Enterprise Upgrade license, and with extended support turned on in Google Admin.

**When Apple's push certificate was renewed or replaced**
1. In Mosyle, go to **Settings > MDM Settings > Push Certificate**. Note the Apple ID and the Created date. The history is also in the Apple Push Certificates Portal (identity.apple.com/pushcert).
2. If the certificate was **renewed**, the push topic stays the same and nothing has to be done on the devices.
3. If it was **replaced**, the push topic changes. Commands to devices enrolled before that fail without an error, until each device is wiped and enrolled again.
4. On **Apple Devices**, enter the Created date under **Push Certificate Status**. Then upload Mosyle's list of converted devices.
5. If you like, block the other devices from the main Wi-Fi network, so that students bring them to IT.$kb$
WHERE slug = 'device-fleet' AND position('**Chromebook update dates**' IN content) = 0;
