-- ClassPulse lessons that belong to a running class, and practice runs.

-- The class session this one was started in. The devices of that class open it by
-- themselves, and it ends with the class.
ALTER TABLE classpulse_sessions ADD COLUMN IF NOT EXISTS lesson_session_id uuid REFERENCES lesson_sessions(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_classpulse_sessions_class ON classpulse_sessions (lesson_session_id) WHERE status = 'active';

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
