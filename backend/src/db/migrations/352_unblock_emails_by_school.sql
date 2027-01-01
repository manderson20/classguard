-- Emails about unblock requests can go to the people chosen for the school of the
-- student or the class, like those about Penalty Box requests (310).
ALTER TABLE school_alert_people ADD COLUMN IF NOT EXISTS unblock_requests BOOLEAN NOT NULL DEFAULT false;

UPDATE kb_articles SET content_version = '0.80.0', updated_at = NOW(), content = rtrim(content, E'\n') || E'\n\n' ||
  '**Emails for Each School.** To email new requests to the administrators of the student''s own school, open **Safety Alerts** and choose **Alerting**. Add them under their school and check **Unblock Requests**. They then get the requests from their students and classes, and the addresses under **Email Alerts** get the others: schools where nobody is chosen, people without a school, and people who weren''t signed in. The email names who asked, so an administrator whose role covers only one school belongs under that school, not under **Email Alerts**.'
WHERE slug = 'unblock-requests' AND strpos(content, '**Emails for Each School.**') = 0;

-- Only replaces text that ClassGuard shipped.
UPDATE kb_articles SET content_version = '0.80.0', updated_at = NOW(), content = replace(content,
  'filter bypass and Penalty Box requests. Penalty Box requests go to them alone, without the wait for the district list.',
  'filter bypass, Penalty Box requests and unblock requests. Both kinds of requests go to them alone, without the wait for the district list.')
WHERE slug = 'safety-alerts';
