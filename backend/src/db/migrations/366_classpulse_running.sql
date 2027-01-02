-- Running a ClassPulse lesson: a timer, showing the right answer, a quick check,
-- picking a student, showing one answer, and students at their own pace.

-- Until when a slide can be answered, and whether the class sees what is right.
-- No row: open, without a time.
CREATE TABLE IF NOT EXISTS classpulse_slide_runs (
  session_id uuid NOT NULL REFERENCES classpulse_sessions(id) ON DELETE CASCADE,
  page_id    uuid NOT NULL REFERENCES classpulse_pages(id) ON DELETE CASCADE,
  closes_at  timestamptz,
  revealed   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (session_id, page_id)
);

-- What a student tapped last. person: the student, or a made-up one in a practice run.
CREATE TABLE IF NOT EXISTS classpulse_checks (
  session_id uuid NOT NULL REFERENCES classpulse_sessions(id) ON DELETE CASCADE,
  person     uuid NOT NULL,
  feeling    text NOT NULL CHECK (feeling IN ('got_it', 'not_sure', 'lost')),
  at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, person)
);

ALTER TABLE classpulse_session_students ADD COLUMN IF NOT EXISTS picked_at timestamptz;

-- mode is 'teacher_paced' or 'student_paced'. With due_at the lesson stays open until
-- then, also after the class.
ALTER TABLE classpulse_sessions ADD COLUMN IF NOT EXISTS due_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_classpulse_sessions_due ON classpulse_sessions (due_at) WHERE status = 'active' AND due_at IS NOT NULL;

-- Questions whose answers are shown the other way than usual: drawings on one
-- slide, markers side by side.
ALTER TABLE classpulse_sessions ADD COLUMN IF NOT EXISTS flipped_question_ids uuid[] NOT NULL DEFAULT '{}';
-- The one answer that the class screen shows
ALTER TABLE classpulse_sessions ADD COLUMN IF NOT EXISTS shown_response_id uuid REFERENCES classpulse_responses(id) ON DELETE SET NULL;

UPDATE kb_articles SET content = replace(replace(content,
  'Students never see the right answer.', 'Students only see the right answer when you show it to them.'),
  '**Not in the Lesson** lists', $md$**While you teach**
- **Timer:** choose how long students have. The time shows on the class screen and on their own screens. When it ends, what they have so far is handed in and answers close. **Close Answers** does it right away.
- **Show the Right Answer** closes the question, and shows what is right on the class screen and to every student.
- **Quick Check:** students can tap **Got It**, **Not Sure** or **Lost** at any moment. Only you see who tapped what. **Start Over** clears it.
- **Pick a Student** picks a random name from those who are there, and nobody twice until everyone had a turn.
- **Show This Answer** beside an answer puts that one on the class screen, without the name.
- **Side by Side** and **On One Slide** change how you and the class screen see drawings and markers.

**Students at their own pace.** Click **Pace**, or choose it when you start the lesson. Students then move through the slides themselves, and you see which slide each one is on. With **Until a Date** the lesson stays open after class and ends by itself. Students find it at **/pulse** on your ClassGuard address after they sign in, in **My Lesson** on an iPad, or with the link you copy under **Pace**. At home that only works if your ClassGuard address can be reached from outside the school.

**Not in the Lesson** lists$md$),
  content_version = '0.85.0', updated_at = NOW()
WHERE slug = 'classpulse' AND position('**Not in the Lesson** lists' IN content) > 0;
