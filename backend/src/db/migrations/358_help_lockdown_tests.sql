-- Migration 358: what a lockdown test does on each kind of device (0.80.4).
-- Only in text a school hasn't changed.
UPDATE kb_articles SET content_version = '0.80.4', updated_at = NOW(),
  content = replace(content,
    'and only the test page (plus the Google resources it needs) loads.',
    'and only the test page, with what it needs, loads. The test fills the screen. Links from `forms.gle` work, and so do tests on other websites. A video or another website inside the test page doesn''t load.')
WHERE slug = 'lockdown-tests' AND content LIKE '%and only the test page (plus the Google resources it needs) loads.%';

UPDATE kb_articles SET content_version = '0.80.4', updated_at = NOW(),
  content = replace(replace(content,
    'closing the test tab, or switching to another app', 'closing the test tab, leaving full screen, following a link out of the test, or switching to another app'),
    'with a running count.', 'with a running count. What happens while a device is offline is counted when it''s back.')
WHERE slug = 'lockdown-tests' AND content LIKE '%closing the test tab, or switching to another app%';

UPDATE kb_articles SET content_version = '0.80.4', updated_at = NOW(),
  content = replace(replace(content,
    '- If a Chromebook''s lid is closed mid-test, the lock''s protections resume when it wakes.',
    '- If a device''s lid is closed mid-test, or Chrome is closed and opened again, the test comes back.'),
    '**Limits.** This is a *soft* lock enforced by the ClassGuard browser extension: it controls the browser, but it can''t stop a student switching to another application — that is detected and reported instead. It applies to devices running the ClassGuard extension.',
    '**On each device.**' || E'\n' ||
    '- **Chromebooks:** the extension keeps the test in front.' || E'\n' ||
    '- **Macs, and Windows and Linux computers:** the extension does the same in Chrome. With the ClassGuard app, other browsers also close during the test.' || E'\n' ||
    '- **iPads:** ClassGuard can''t lock an iPad. Use your device management or the testing company''s own app.' || E'\n\n' ||
    '**Limits.** This is a *soft* lock. Another app can still open for a moment: ClassGuard brings the test back in front and counts it. It can''t see a second display or a phone, so keep walking around the room. In Google Admin, turn off incognito windows, guest mode and adding other people in Chrome for students. For a Google Forms quiz on school Chromebooks, Google''s own **Locked mode** is stronger. It is a setting of the quiz, and such a quiz opens only on those Chromebooks.')
WHERE slug = 'lockdown-tests' AND content LIKE '%**Limits.** This is a *soft* lock enforced by the ClassGuard browser extension%';
