-- Questions inside a video, and tries with points off.

-- { kind: 'youtube' | 'vimeo' | 'file', id, hash, file, title, duration, own_player, options }
ALTER TABLE classpulse_pages ADD COLUMN IF NOT EXISTS video jsonb;

-- at_seconds: where the video stops for this question. Null: at its end.
-- tries: null means that students can change their answer until it closes.
ALTER TABLE classpulse_questions ADD COLUMN IF NOT EXISTS at_seconds numeric(8,1);
ALTER TABLE classpulse_questions ADD COLUMN IF NOT EXISTS tries smallint CHECK (tries BETWEEN 1 AND 10);
ALTER TABLE classpulse_questions ADD COLUMN IF NOT EXISTS off_per_try numeric(6,2);
ALTER TABLE classpulse_questions ADD COLUMN IF NOT EXISTS lowest_score numeric(6,2);

-- tried: the wrong answers before this one
ALTER TABLE classpulse_responses ADD COLUMN IF NOT EXISTS tries smallint NOT NULL DEFAULT 1;
ALTER TABLE classpulse_responses ADD COLUMN IF NOT EXISTS tried jsonb NOT NULL DEFAULT '[]';

-- The video on the class screen. command: what the teacher pressed last, with a
-- number that goes up, so that the screen does each one once.
CREATE TABLE IF NOT EXISTS classpulse_video_runs (
  session_id  uuid NOT NULL REFERENCES classpulse_sessions(id) ON DELETE CASCADE,
  page_id     uuid NOT NULL REFERENCES classpulse_pages(id) ON DELETE CASCADE,
  question_id uuid REFERENCES classpulse_questions(id) ON DELETE SET NULL,
  playing     boolean NOT NULL DEFAULT false,
  at_seconds  numeric(8,1) NOT NULL DEFAULT 0,
  command     jsonb NOT NULL DEFAULT '{"n": 0}',
  asked       uuid[] NOT NULL DEFAULT '{}',
  passed      uuid[] NOT NULL DEFAULT '{}',
  screen_at   timestamptz,
  blocked     boolean NOT NULL DEFAULT false,
  PRIMARY KEY (session_id, page_id)
);

-- How far a student got at their own pace. again: how often they watched the part
-- before a question again.
CREATE TABLE IF NOT EXISTS classpulse_video_progress (
  session_id uuid NOT NULL REFERENCES classpulse_sessions(id) ON DELETE CASCADE,
  page_id    uuid NOT NULL REFERENCES classpulse_pages(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at_seconds numeric(8,1) NOT NULL DEFAULT 0,
  passed     uuid[] NOT NULL DEFAULT '{}',
  again      jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (session_id, page_id, student_id)
);

-- What each standby says about its copies of slide pictures and videos:
-- { total, missing, gone, problem }, and since when something is missing.
ALTER TABLE screenshot_copies ADD COLUMN IF NOT EXISTS lesson_files jsonb;
ALTER TABLE screenshot_copies ADD COLUMN IF NOT EXISTS lesson_files_since timestamptz;

UPDATE kb_articles SET content = replace(content, '**Students at their own pace.**', $md$**Questions inside a video**
1. In the lesson, click **Add Slide**, then **Video**.
2. Paste the link of a YouTube or Vimeo video, or upload a video file.
3. Play the video to where you want to ask something, and click **Add Question**. The video stops there by itself.

- **Together:** open **Show to Class** first, because the video plays there. At a question, students answer on their own devices. You click **Continue Video**, **Play Last Part Again**, **Show the Right Answer** or **Skip This Question**.
- **Own pace:** each student watches on their own device.
- **Watch Last Part Again** plays the video from the question before.
- **Limit Watching Again**, **Answer Needed to Go On** and **No Skipping Ahead** work with videos you upload, and with Vimeo videos of a paid Vimeo account. YouTube doesn't allow them: there a student can always go on, sees a warning, and gets 0 for the question. They can go back and answer it until the lesson ends.
- Vimeo only works after someone with the **ClassPulse Settings** permission turns on **Allow Vimeo** in ClassPulse Admin. Vimeo's terms say that users must be 18, or use it through a parent's account.
- Uploaded videos are MP4 or WebM files. A video recorded on an iPhone may need **Settings > Camera > Formats > Most Compatible** on the phone first. They are only in ClassGuard's backups if your administrator turned that on, so keep the original file.

**Tries and points.** A question with a right answer can have **Tries**, **Points Off for Each Extra Try**, and a **Lowest Score**. Students see after each try if it was right. Without a number of tries, they can change their answer until it closes, and don't see if it is right until you show it.

**Students at their own pace.**$md$),
  content_version = '0.86.0', updated_at = NOW()
WHERE slug = 'classpulse' AND position('**Students at their own pace.**' IN content) > 0;

-- Slide pictures and videos on every server and in backups. Only replaces shipped text.
UPDATE kb_articles SET content_version = '0.86.0', updated_at = NOW(), content = replace(replace(replace(content,
  'The **Screenshots** column shows how many each server has.',
  'The **Screenshots** column shows how many each server has. Slide pictures and uploaded videos of ClassPulse lessons are copied the same way, under **Lesson Files**.'),
  'Pictures of blocked pages that nobody started to review are left out. Download this file as well.',
  'Pictures of blocked pages that nobody started to review are left out. The slide pictures of ClassPulse lessons are in the same file. Uploaded videos are only in it if you turn on **Include Lesson Videos**, because they can be large. Download this file as well.'),
  '**Restoring screenshots** (superadmin-only) only adds',
  '**Restoring screenshots and lesson files** (superadmin-only) only adds')
WHERE slug = 'backup-restore' AND strpos(content, '**Lesson Files**') = 0;
