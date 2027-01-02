-- Migration 381: lockdown tests also close other apps on Macs and PCs. Only in
-- text a school hasn't changed.
UPDATE kb_articles SET content_version = '0.90.0', updated_at = NOW(),
  content = replace(content,
    'With the ClassGuard app, other browsers also close during the test.',
    'With the ClassGuard app, every app except Chrome also closes during the test. Students get a message and 10 seconds to save their work. An app that still asks about unsaved work is hidden, and comes back after the test. Under **Apps That May Stay Open** on the **Lockdown Tests** page, an administrator can add apps such as a calculator or a reading tool.')
WHERE slug = 'lockdown-tests' AND content LIKE '%With the ClassGuard app, other browsers also close during the test.%';

UPDATE kb_articles SET content_version = '0.90.0', updated_at = NOW(),
  content = replace(content,
    'Another app can still open for a moment: ClassGuard brings the test back in front and counts it. It can''t see a second display or a phone',
    'Another app can still open for a moment: ClassGuard brings the test back in front and counts it. It can''t see a phone')
WHERE slug = 'lockdown-tests' AND content LIKE '%It can''t see a second display or a phone%';
