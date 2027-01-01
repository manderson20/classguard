-- Printed cards that young students hold up to the iPad's camera to sign in to
-- ClassPulse lessons (services/studentCards.js). Only the newest card of a student
-- works. Older ones stay, so that a try with one still shows whose it was.
CREATE TABLE IF NOT EXISTS student_cards (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id  UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash   TEXT        NOT NULL UNIQUE,
  code_sealed TEXT,                 -- to print it again; emptied when it is replaced
  ends_on     DATE        NOT NULL, -- the last day of the school year it works for
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  replaced_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_student_cards_current ON student_cards (student_id) WHERE replaced_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_student_cards_student ON student_cards (student_id);

-- Students who are signed in to My Lesson on an iPad, with a card or with Google.
-- It opens ClassPulse lessons and nothing else (services/lessonSignIns.js).
CREATE TABLE IF NOT EXISTS lesson_sign_ins (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id    UUID        REFERENCES student_cards(id) ON DELETE CASCADE, -- empty: with Google
  shared     BOOLEAN     NOT NULL DEFAULT false,
  ends_on    DATE        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_lesson_sign_ins_card ON lesson_sign_ins (card_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_lesson_sign_ins_student ON lesson_sign_ins (student_id) WHERE ended_at IS NULL;

-- Every sign-in to My Lesson, and every try with a card that no longer works.
CREATE TABLE IF NOT EXISTS lesson_sign_in_log (
  id          BIGSERIAL   PRIMARY KEY,
  student_id  UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  method      TEXT        NOT NULL CHECK (method IN ('card', 'google')),
  result      TEXT        NOT NULL CHECK (result IN ('ok', 'replaced', 'ended', 'off')),
  device_name TEXT,
  serial      TEXT,
  ip          TEXT,
  at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lesson_sign_in_log_at ON lesson_sign_in_log (at DESC);
CREATE INDEX IF NOT EXISTS idx_lesson_sign_in_log_student ON lesson_sign_in_log (student_id, at DESC);

INSERT INTO kb_articles (slug, title, category, page_paths, content_version, content)
SELECT 'student-cards', 'Student Cards and iPads', category, ARRAY['/admin/student-cards'], '0.84.0', $md$Young students can join ClassPulse lessons on an iPad without typing. They open the **My Lesson** icon, and sign in with Google or by holding a printed card up to the camera. The class's lesson then opens by itself.

A card only opens ClassPulse lessons, and nothing else in ClassGuard.

**Print the cards of a class**
1. Open the class, and click **Students**.
2. Click **Student Cards**, then **Print All Cards**. To print only some, check their names first.
3. Print the file, and cut along the lines. There are eight cards on a page.

Printing again gives the same cards. A card stays the same all school year.

**A card is lost, or someone else used it.** In the same window, click **⋯** beside the student, then **Replace Card**. The old card stops working right away, and every iPad that is signed in with it is signed out. Then print the new one.

**On the iPad**
- On a student's own iPad, the student stays signed in all school year. **Not Amelia?** signs out.
- A shared iPad signs out by itself when the lesson ends, or after 10 minutes without a touch. The student's name is at the top of the lesson, with **Switch Student** beside it.
- The first time, the iPad asks to use the camera. Tap **Allow**. It can ask again later.
- Shared iPads only use cards. After a Google sign-in, the iPad would offer that student's account to the next one.

**For admins: set it up**
1. Go to **Policies & Safety** > **Student Cards** > **Setup**.
2. Under **End of the School Year**, choose the last day that cards work, and click **Save**. After that day every student needs a new card.
3. Click **Download the Icon Picture**, and copy the address for the iPads: one for iPads that one student uses, another for iPads that students share.
4. In Mosyle, add a **Web Clip** profile. Use the name **My Lesson**, the address and the picture, turn on full screen, and assign it to those iPads.

The camera only works when ClassGuard has a web certificate that the iPads trust.

**Which iPad it was.** An iPad doesn't tell a website its serial number. ClassGuard shows the name it knows from your network controller, or else the network address. If your device management can fill in the serial number, add **ipad=** and its placeholder to the end of the address, after **?**, or after **&** when the address already has a **?**. Try it on one iPad first.

**See how cards are used.** **Sign-Ins** lists who signed in, when and on which iPad, and every try with an old or replaced card. Search for one student, or click **Download** for a file. Entries are kept for a year. Zabbix gets counts without names, and warns when there are more than 20 tries with old cards in an hour.$md$
FROM kb_articles WHERE slug = 'classpulse'
ON CONFLICT (slug) DO NOTHING;

UPDATE kb_articles SET content = replace(content, 'A lesson doesn''t open by itself on an iPad: students go to **/pulse** and type the code.',
    'With the **My Lesson** icon, a lesson also opens by itself on students'' iPads: see **Student Cards and iPads**. Without it, students go to **/pulse** and type the code.'),
  content_version = '0.84.0', updated_at = NOW()
WHERE slug = 'classpulse' AND position('A lesson doesn''t open by itself on an iPad: students go to **/pulse** and type the code.' IN content) > 0;
