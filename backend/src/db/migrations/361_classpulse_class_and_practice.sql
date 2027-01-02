-- ClassPulse lessons that belong to a running class, and practice runs.

-- The class session this one was started in. The devices of that class open it by
-- themselves, and it ends with the class.
ALTER TABLE classpulse_sessions ADD COLUMN IF NOT EXISTS lesson_session_id uuid REFERENCES lesson_sessions(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_classpulse_sessions_class ON classpulse_sessions (lesson_session_id) WHERE status = 'active';

-- "Lesson and These Websites": { filter_id, filter_name, allowed_domains, open_urls }.
-- classroom_lock_enabled is "Lesson Only". Without either, the lesson is just a tab.
ALTER TABLE classpulse_sessions ADD COLUMN IF NOT EXISTS websites jsonb;

-- A practice run is a session that only its teacher is in, together with a few
-- made-up students. It is deleted when it ends.
ALTER TABLE classpulse_sessions ADD COLUMN IF NOT EXISTS is_practice boolean NOT NULL DEFAULT false;
ALTER TABLE classpulse_session_students ALTER COLUMN student_id DROP NOT NULL;
ALTER TABLE classpulse_session_students ADD COLUMN IF NOT EXISTS practice_id uuid;
ALTER TABLE classpulse_session_students ADD COLUMN IF NOT EXISTS practice_name text;
ALTER TABLE classpulse_session_students ADD CONSTRAINT classpulse_students_real_or_practice CHECK ((student_id IS NULL) = (practice_id IS NOT NULL));
ALTER TABLE classpulse_responses ALTER COLUMN student_id DROP NOT NULL;
ALTER TABLE classpulse_responses ADD COLUMN IF NOT EXISTS practice_id uuid;
ALTER TABLE classpulse_responses ADD CONSTRAINT classpulse_responses_real_or_practice CHECK ((student_id IS NULL) = (practice_id IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS classpulse_responses_practice ON classpulse_responses (session_id, question_id, practice_id) WHERE practice_id IS NOT NULL;

-- What the teacher writes on a slide while teaching. version goes up with every change.
CREATE TABLE IF NOT EXISTS classpulse_ink (
  session_id uuid NOT NULL REFERENCES classpulse_sessions(id) ON DELETE CASCADE,
  page_id    uuid NOT NULL REFERENCES classpulse_pages(id) ON DELETE CASCADE,
  items      jsonb NOT NULL DEFAULT '[]',
  version    integer NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, page_id)
);
