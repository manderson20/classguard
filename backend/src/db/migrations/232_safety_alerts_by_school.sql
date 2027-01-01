-- Who hears about a school's own students first (services/safetyRecipients.js).
CREATE TABLE IF NOT EXISTS school_alert_people (
  school_id     UUID    NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  email         TEXT    NOT NULL,
  safety        BOOLEAN NOT NULL DEFAULT true,   -- urgent flagged pages
  ai_chats      BOOLEAN NOT NULL DEFAULT true,   -- urgent AI chats of students
  filter_bypass BOOLEAN NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX IF NOT EXISTS school_alert_people_once ON school_alert_people (school_id, lower(email));

-- Emails for the district list that wait to see whether the school acts first.
-- A row goes away once it's sent or no longer needed.
CREATE TABLE IF NOT EXISTS safety_alerts_waiting (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       TEXT        NOT NULL,
  ref_id     UUID        NOT NULL,
  recipients TEXT[]      NOT NULL,
  subject    TEXT        NOT NULL,
  body       TEXT        NOT NULL,
  reason     TEXT        NOT NULL,
  due_at     TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Only replaces shipped text.
UPDATE kb_articles SET content_version = '0.66.0', updated_at = NOW(), content = replace(replace(replace(content,
  '- Everyone on the **Alert Recipients** list gets an email.',
  '- The people you chose for the student''s school get an email first, and then the **District List**. Without people for that school, the district list hears right away.'),
  '- The same people get emails about **Filter Bypass Alerts**.',
  '- The **District List** also gets emails about **Filter Bypass Alerts** and internet outages.'),
  '- Alerts about AI chats go to separate people, chosen under **AI Chats**.',
  '- For urgent AI chats, the district list is a separate one, chosen under **AI Chats**.

**Alerts by school.** Under **Alerting**, add the counselor and principal of each school, and choose which alerts each of them gets: flagged pages, AI chats and filter bypass.
- **When the District List hears** is 15 minutes later unless you change it, and only if nobody has started on the alert. Starting on it means changing its status or assigning it to someone. You can also have both hear at the same time.
- If the email to the school can''t be sent, the district list gets it right away.
- A student who belongs to two schools reaches the people of both. A student without a school goes straight to the district list. Schools come from **Roster Sync**, on the **Schools** tab.
- **Can''t open** beside an address means that the person gets the email but can''t open the page it points to. Add the permission to one of their roles.
- The red banner inside ClassGuard still goes to everyone who may open the page, whichever school they work at.')
WHERE slug = 'safety-alerts' AND strpos(content, '**Alerts by school.**') = 0;

UPDATE kb_articles SET content_version = '0.66.0', updated_at = NOW(), content = replace(content,
  'The addresses under **Settings** get an email right away for urgent chats, and a reminder',
  'The addresses under **Settings** get an email right away for urgent chats. If the student''s school has its own people under **Safety Alerts**, those hear first. The addresses also get a reminder')
WHERE slug = 'ai-chats' AND strpos(content, 'those hear first') = 0;

UPDATE kb_articles SET content_version = '0.66.0', updated_at = NOW(), content = replace(content,
  'and the people listed under **Safety Alerts** get an email.',
  'and the people chosen under **Safety Alerts** get an email.')
WHERE slug = 'filter-bypass';
