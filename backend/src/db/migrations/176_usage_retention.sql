-- Screen time used to be kept forever, and is now kept for a year unless the
-- school chooses otherwise. See services/usageRetention.js. The first cleanup
-- waits 7 days, so that there is time to choose.
INSERT INTO settings (key, value, updated_at)
VALUES ('usage_cleanup_from', to_char((NOW() + INTERVAL '7 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), NOW())
ON CONFLICT (key) DO NOTHING;

-- Help. Each sentence is replaced only where it still stands as shipped.
UPDATE kb_articles SET content_version = '0.48.0', updated_at = NOW(), content = replace(content,
  $kb$App use is deleted after a year.$kb$,
  $kb$App use is deleted after a year, unless your school chose another time under **Settings**, on the **DNS & Retention** tab.$kb$)
WHERE slug = 'mac-app-use' AND strpos(content, $kb$App use is deleted after a year.$kb$) > 0;

UPDATE kb_articles SET content_version = '0.48.0', updated_at = NOW(), content = replace(content,
  $kb$What was already saved stays until it is a year old.$kb$,
  $kb$What was already saved stays until it is old enough to be deleted.$kb$)
WHERE slug = 'mac-app-use' AND strpos(content, $kb$What was already saved stays until it is a year old.$kb$) > 0;

UPDATE kb_articles SET content_version = '0.48.0', updated_at = NOW(), content = replace(content,
  $kb$It's 90 days unless someone changes it on the server, and the page shows how.$kb$,
  $kb$It's 90 days unless someone changes it on the server, and the page shows how.
  - **Screen Time and App Use:** how long both are kept, from 90 days to forever. It's one year unless you change it. Anything older is deleted each night and can't be brought back.$kb$)
WHERE slug = 'settings' AND strpos(content, $kb$It's 90 days unless someone changes it on the server, and the page shows how.$kb$) > 0;

UPDATE kb_articles SET content_version = '0.48.0', updated_at = NOW(), content = replace(content,
  $kb$**Screen Time** counts time in Chrome, on Chromebooks too, so the two can differ.$kb$,
  $kb$**Screen Time** adds up every type of device, and time on two at once counts once, so the two can differ.$kb$)
WHERE slug = 'mac-app-use' AND strpos(content, $kb$**Screen Time** counts time in Chrome, on Chromebooks too, so the two can differ.$kb$) > 0;
