-- The live class page: chat and off-task switches, a filter for some of the
-- students, and unblock requests made for a class or one of its students.

ALTER TABLE classes ADD COLUMN IF NOT EXISTS student_chat    boolean NOT NULL DEFAULT true;
ALTER TABLE classes ADD COLUMN IF NOT EXISTS off_task_alerts boolean NOT NULL DEFAULT true;

-- A student with a row here has these settings instead of the class's own.
CREATE TABLE IF NOT EXISTS lesson_student_filters (
  lesson_id          uuid NOT NULL REFERENCES lesson_sessions(id) ON DELETE CASCADE,
  student_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restriction_mode   text NOT NULL CHECK (restriction_mode IN ('focus', 'block', 'monitor')),
  allowed_domains    jsonb NOT NULL DEFAULT '[]',
  blocked_domains    jsonb NOT NULL DEFAULT '[]',
  blocked_categories jsonb NOT NULL DEFAULT '[]',
  open_urls          jsonb NOT NULL DEFAULT '[]',
  max_tabs           int,
  filter_id          uuid REFERENCES teacher_scenes(id) ON DELETE SET NULL,
  filter_name        text,
  PRIMARY KEY (lesson_id, student_id)
);

-- What each student is limited to by the classes going on now.
CREATE OR REPLACE VIEW lesson_rules AS
  SELECT ls.id, cm.student_id, ls.class_id, ls.started_at,
         CASE WHEN o.student_id IS NULL THEN ls.restriction_mode   ELSE o.restriction_mode   END AS restriction_mode,
         CASE WHEN o.student_id IS NULL THEN ls.allowed_domains    ELSE o.allowed_domains    END AS allowed_domains,
         CASE WHEN o.student_id IS NULL THEN ls.blocked_domains    ELSE o.blocked_domains    END AS blocked_domains,
         CASE WHEN o.student_id IS NULL THEN ls.blocked_categories ELSE o.blocked_categories END AS blocked_categories,
         CASE WHEN o.student_id IS NULL THEN ls.open_urls          ELSE o.open_urls          END AS open_urls,
         CASE WHEN o.student_id IS NULL THEN ls.max_tabs           ELSE o.max_tabs           END AS max_tabs
  FROM lesson_sessions ls
  JOIN class_members cm ON cm.class_id = ls.class_id
  LEFT JOIN lesson_student_filters o ON o.lesson_id = ls.id AND o.student_id = cm.student_id
  WHERE ls.is_active;

-- student_id is whoever asked. This is the student a teacher asked for.
ALTER TABLE unblock_requests ADD COLUMN IF NOT EXISTS for_student_id uuid REFERENCES users(id) ON DELETE CASCADE;
DROP INDEX IF EXISTS unblock_requests_student_pending;
CREATE UNIQUE INDEX unblock_requests_student_pending ON unblock_requests
  (student_id, domain, kind, COALESCE(class_id, '00000000-0000-0000-0000-000000000000'), COALESCE(for_student_id, '00000000-0000-0000-0000-000000000000'))
  WHERE status = 'pending' AND student_id IS NOT NULL;
