-- Notices for unblock requests: staff hear when one comes in, and whoever asked
-- hears the answer.
ALTER TABLE unblock_requests
  ADD COLUMN IF NOT EXISTS answer_message TEXT,         -- shown to whoever asked; review_note is for staff
  ADD COLUMN IF NOT EXISTS answer_seen_at TIMESTAMPTZ,  -- when Chrome showed the answer
  ADD COLUMN IF NOT EXISTS emailed_at     TIMESTAMPTZ;  -- when staff got an email about it

-- Nobody hears about requests from before this update.
UPDATE unblock_requests SET emailed_at = NOW(), answer_seen_at = CASE WHEN status <> 'pending' THEN NOW() END;

-- Read with every heartbeat from Chrome.
CREATE INDEX IF NOT EXISTS unblock_requests_answers ON unblock_requests (student_id)
  WHERE status <> 'pending' AND answer_seen_at IS NULL;

-- Only replaces shipped text.
UPDATE kb_articles SET content_version = '0.64.0', updated_at = NOW(), content = replace(replace(replace(content,
  ' A teacher who asked from a class does see it.', ''),
  'The reason you enter isn''t shown to the student.',
  'You can write a message for the person who asked, and a note only staff can see.'),
  '**Open now** lists the sites',
  '**Hearing about new requests.** People who may answer requests see a line at the top of ClassGuard as soon as one comes in, on whichever page they are. Click **Email Alerts** to also send new requests to one or more addresses. The first one is emailed within about a minute. After an email, ClassGuard collects new requests for 10 minutes and sends them together, and leaves out the ones you already answered. This needs a mail server under **Settings**.

**What the person who asked sees.** The answer appears in Chrome within about half a minute, with your message if you wrote one. If Chrome is closed, it appears the next time they use it, for up to 7 days. Staff also get it by email. Someone who wasn''t signed in and typed an email address gets an email only if that address belongs to an account in ClassGuard.

**Open now** lists the sites')
WHERE slug = 'unblock-requests' AND strpos(content, '**Hearing about new requests.**') = 0;
