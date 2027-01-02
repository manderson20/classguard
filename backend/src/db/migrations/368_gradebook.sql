-- ClassPulse gradebook: a lesson that was taught stays as it was, scores given by
-- hand, and slides shared as notes.

-- What the lesson was when it ended: { title, kind, pages: [{ …, questions: [{ …, options }] }], skipped }.
-- Until then a session shows the lesson itself (services/classpulseTaught.js).
ALTER TABLE classpulse_sessions ADD COLUMN IF NOT EXISTS taught jsonb;

-- So answers and the teacher's writing stay when a question or slide is removed later.
ALTER TABLE classpulse_responses DROP CONSTRAINT IF EXISTS classpulse_responses_question_id_fkey;
ALTER TABLE classpulse_ink       DROP CONSTRAINT IF EXISTS classpulse_ink_page_id_fkey;

-- { note, drawing }: how a student got to the answer
ALTER TABLE classpulse_responses ADD COLUMN IF NOT EXISTS work jsonb;

-- A score that the teacher gave or changed. Without a row, ClassGuard's own counts.
-- left_out: this question doesn't count for this student.
CREATE TABLE IF NOT EXISTS classpulse_scores (
  session_id  uuid NOT NULL REFERENCES classpulse_sessions(id) ON DELETE CASCADE,
  question_id uuid NOT NULL,
  student_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score       numeric(6,2) CHECK (score >= 0),
  left_out    boolean NOT NULL DEFAULT false,
  rubric      jsonb,
  note        text,
  graded_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  graded_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, question_id, student_id)
);

-- Slides that students can look back at. No row: nothing is shared.
CREATE TABLE IF NOT EXISTS classpulse_notes (
  session_id  uuid PRIMARY KEY REFERENCES classpulse_sessions(id) ON DELETE CASCADE,
  page_ids    uuid[] NOT NULL,
  with_ink    boolean NOT NULL DEFAULT true,
  google_link boolean NOT NULL DEFAULT false,
  shared_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  shared_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_classpulse_sessions_lesson ON classpulse_sessions (lesson_id);

-- Scores have to last longer than a school year. ClassPulse Admin showed 90 before.
INSERT INTO settings (key, value, updated_at) VALUES ('classpulse_response_retention_days', '400', NOW())
ON CONFLICT (key) DO UPDATE SET value = '400', updated_at = NOW() WHERE settings.value = '90';

UPDATE kb_articles SET content = replace(replace(content,
'**Organize and share.**', $md$**Gradebook.** Every question with points counts. Open **Gradebook** in the menu and choose a class.

- **Scores** shows every student and lesson. **Compare Sections** shows one lesson in all your classes side by side, with the questions most students missed first.
- Click a lesson to see every student and question. Click an answer to grade it, give another score, or write a note to the student. **⋯** leaves the question out for that student, or goes back to ClassGuard's score.
- You grade drawings and written answers yourself, also short answers without a list of right answers. Until then they don't count, and the total says how many are left.
- A question without an answer gets 0 once the lesson is over. A student who wasn't there gets no score, and a question you never got to doesn't count for anyone.
- **Export** makes a file for Excel or any other spreadsheet, or a Google Sheet in your own Google Drive. The sheet doesn't change when you grade more later.
- You only see your own classes.

**Settings of a question.** Click **Settings** under the question:

| Setting | What it does |
|---|---|
| **Several Right Answers** | Students have to choose all the right ones |
| **Partial Credit** | Some right choices earn some of the points. Each wrong choice takes one right choice away |
| **Extra Credit** | Adds points, and never takes any away |
| **Required** | At their own pace, students are reminded before they go on without an answer |
| **Capital Letters Matter** | For short answers with a list of right answers |
| **Show Your Work** | Students can add a note or a drawing. It doesn't change the score |
| **Rubric** | Points for each thing you look for, in drawings and written answers |

**One lesson, several classes.** Every start is fresh, and each class keeps its own answers. When you change the lesson later, classes that already had it keep their questions, right answers and scores. **Your Sections** at the top of the lesson shows who had it and when.

**Share Slides as Notes.** Open the results of a lesson and click **Share Slides as Notes**. Choose the slides, and if your writing on them is included. The whole class can look back at them, also students who were absent, without the questions and answers. Students find them at **/pulse** on your ClassGuard address or in **My Lesson** on an iPad, and can save them as a PDF. Your notes to them are there too. At home that only works if your ClassGuard address can be reached from outside the school. **Stop Sharing** takes the slides away again.

**Organize and share.**$md$),
'sets how long answers are kept (90 days to start with)', 'sets how long answers and scores are kept (400 days to start with)'),
  content_version = '0.87.0', updated_at = NOW()
WHERE slug = 'classpulse' AND position('**Share Slides as Notes.**' IN content) = 0;
