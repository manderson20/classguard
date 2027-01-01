-- Emails to administrators about new Penalty Box requests: the people chosen for
-- the student's school, or the addresses chosen on the Penalty Box page.
ALTER TABLE school_alert_people ADD COLUMN IF NOT EXISTS penalty_box BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE penalty_box_requests ADD COLUMN IF NOT EXISTS emailed_at TIMESTAMPTZ; -- no email needed after this

-- Only replaces text that ClassGuard shipped.
UPDATE kb_articles SET content_version = '0.73.4', updated_at = NOW(), content = replace(content,
  '- On the **Penalty Box** page, click **Approve** to put the student in',
  '- To email the administrators of the student''s own school, open **Safety Alerts** and choose **Alerting**. Add them under their school and check **Penalty Box Requests**. ClassGuard finds a student''s school from their place in Google (the organizational unit), as set up in **Roster Sync** on the **Schools** tab.
- To email someone about the other students, click **Email Alerts** on the **Penalty Box** page and enter their addresses. They hear about students without a school, and about schools where nobody is chosen. A student who belongs to two schools reaches the people of both.
- The first request is emailed within about a minute. After an email, ClassGuard collects new requests for 10 minutes and sends them together, and leaves out the ones that were already answered. The email names the teacher and the class, and links to the page. It doesn''t name the student or give the reason. This needs a mail server under **Settings**.
- On the **Penalty Box** page, click **Approve** to put the student in')
WHERE slug = 'penalty-box' AND strpos(content, '- On the **Penalty Box** page, click **Approve** to put the student in') > 0
  AND strpos(content, 'click **Email Alerts**') = 0;

UPDATE kb_articles SET content_version = '0.73.4', updated_at = NOW(), content = replace(content,
  'and choose which alerts each of them gets: flagged pages, AI chats and filter bypass.',
  'and choose which alerts each of them gets: flagged pages, AI chats, filter bypass and Penalty Box requests. Penalty Box requests go to them alone, without the wait for the district list.')
WHERE slug = 'safety-alerts';
