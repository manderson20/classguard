-- ClassGuard Usage (Overview > ClassGuard Usage), which replaces Staff Analytics.

-- Which pages of ClassGuard staff open: one row per person, day (the school's)
-- and page. It has no record of single clicks, and nothing about students.
CREATE TABLE IF NOT EXISTS page_use (
  user_id UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day     DATE        NOT NULL,
  page    TEXT        NOT NULL, -- a name from services/usage.js, never an address with an id in it
  opened  INT         NOT NULL DEFAULT 1,
  last_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, day, page)
);
CREATE INDEX IF NOT EXISTS idx_page_use_day ON page_use (day);

-- A class that the bell schedule started says nothing about its teacher.
ALTER TABLE lesson_sessions ADD COLUMN IF NOT EXISTS auto_started BOOLEAN NOT NULL DEFAULT false;
UPDATE lesson_sessions SET auto_started = true WHERE name = 'Auto-started (bell schedule)' AND NOT auto_started;

CREATE INDEX IF NOT EXISTS idx_lesson_sessions_started    ON lesson_sessions (started_at);
CREATE INDEX IF NOT EXISTS idx_classpulse_sessions_started ON classpulse_sessions (started_at);
CREATE INDEX IF NOT EXISTS idx_chat_messages_created      ON chat_messages (created_at);
CREATE INDEX IF NOT EXISTS idx_audit_log_created          ON audit_log (created_at DESC);
