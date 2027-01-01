-- Pages that are open when a class or the Penalty Box starts, and repeated
-- alerts (v0.63.1). Only replaces text that ClassGuard shipped.
UPDATE kb_articles SET content_version = '0.63.1', updated_at = NOW(), content = replace(content,
  'A website your filter closes shows **Website Not Allowed During Lesson**.',
  'A website your filter closes shows **Website Not Allowed During Lesson**. A page that was already open is covered by the same message and muted. Nothing on it is lost, and it comes back when class ends or you allow the website.')
WHERE slug = 'my-classes' AND strpos(content, 'is covered by the same message') = 0;

UPDATE kb_articles SET content_version = '0.63.1', updated_at = NOW(), content = replace(content,
  'that tells them to see their teacher.',
  'that tells them to see their teacher. Pages that were already open are covered by it until the student is released, and keep what was typed on them.')
WHERE slug = 'penalty-box' AND strpos(content, 'Pages that were already open are covered') = 0;

UPDATE kb_articles SET content_version = '0.63.1', updated_at = NOW(), content = replace(content,
  '85 or more is urgent and sends an alert.',
  '85 or more is urgent and sends an alert. If the same student has the same category again within ten minutes, it is counted on that alert ("Happened 3 more times") instead of sending another. After you mark the alert resolved or dismissed, the next one alerts again.')
WHERE slug = 'screenshots' AND strpos(content, 'it is counted on that alert') = 0;
