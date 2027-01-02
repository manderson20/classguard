-- An alert no longer depends on its picture: without one, file_path is empty.
ALTER TABLE screenshots ALTER COLUMN file_path DROP NOT NULL;

CREATE OR REPLACE FUNCTION note_screenshot_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.file_path IS NULL THEN RETURN NULL; END IF;
  INSERT INTO screenshot_deletions (file_path) VALUES (OLD.file_path)
  ON CONFLICT (file_path) DO UPDATE SET deleted_at = NOW();
  RETURN NULL;
END $$;

-- 'concern': something a student typed or searched for (services/concerns.js).
ALTER TABLE screenshots DROP CONSTRAINT IF EXISTS screenshots_trigger_check;
ALTER TABLE screenshots ADD CONSTRAINT screenshots_trigger_check
  CHECK (trigger IN ('teacher_request','content_violation','policy_block','risky_category','manual','concern'));

-- 'background': kept beside a student's other alerts. Nobody has to review it.
ALTER TABLE screenshots DROP CONSTRAINT IF EXISTS screenshots_status_check;
ALTER TABLE screenshots ADD CONSTRAINT screenshots_status_check
  CHECK (status IN ('new','in_review','resolved','dismissed','background'));

-- Each match that belongs to an alert. What was typed is encrypted
-- (services/secretBox.js). source is free text, so that other places a match
-- can come from need no migration.
CREATE TABLE IF NOT EXISTS safety_matches (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  screenshot_id UUID        NOT NULL REFERENCES screenshots(id) ON DELETE CASCADE,
  level         TEXT        NOT NULL CHECK (level IN ('background','review','urgent')),
  source        TEXT        NOT NULL,
  rule          TEXT        NOT NULL,
  url           TEXT,
  page_title    TEXT,
  excerpt       TEXT,
  repeats       INTEGER     NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS safety_matches_alert ON safety_matches (screenshot_id, created_at);
CREATE INDEX IF NOT EXISTS safety_matches_rule  ON safety_matches (rule, created_at);

ALTER TABLE device_view_audit DROP CONSTRAINT IF EXISTS device_view_audit_action_check;
ALTER TABLE device_view_audit ADD CONSTRAINT device_view_audit_action_check CHECK (action IN (
  'live_view_started', 'live_view_stopped', 'screenshot_viewed', 'screenshot_list_viewed',
  'ai_chat_viewed', 'ai_chat_reviewed', 'ai_chat_deleted', 'concern_viewed'
));
