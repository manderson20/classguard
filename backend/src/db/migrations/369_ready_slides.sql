-- ClassPulse: ready-made slides, one question without a lesson, older sessions out of
-- the way, and a website or a sound on a slide.

-- { url, label }
ALTER TABLE classpulse_pages ADD COLUMN IF NOT EXISTS website jsonb;
-- { file, title } (services/lessonSounds.js)
ALTER TABLE classpulse_pages ADD COLUMN IF NOT EXISTS audio jsonb;

-- Made by Ask One Question: not in the library
ALTER TABLE classpulse_lessons ADD COLUMN IF NOT EXISTS quick boolean NOT NULL DEFAULT false;

ALTER TABLE classpulse_sessions ADD COLUMN IF NOT EXISTS archived_at timestamptz;

-- Slides that staff saved for everyone. Our own are in services/readySlides.js.
CREATE TABLE IF NOT EXISTS classpulse_ready_slides (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  part       text NOT NULL CHECK (part IN ('beginning', 'during', 'end')),
  subjects   text[] NOT NULL DEFAULT '{}',
  page       jsonb NOT NULL,
  image_url  text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

UPDATE kb_articles SET content = replace(replace(replace(content,
'**Practice first.**', $md$**Other ways to begin.** The ClassPulse page has four:

- **Use Google Slides** makes a new lesson from a presentation in your Drive.
- **Use a PDF** makes each page a slide, 100 at most. Its links and animations don't come along.
- **Start Empty** lets you build it slide by slide.
- **Ask One Question** is for a question you think of during class. It earns no points and isn't kept in the library. It's in **ClassPulse** on the live class page too.

**Ready-Made Slides.** Click **Add Slide**, then **Ready-Made Slides**. Check the ones you want, click **Add Slides**, and change any word. To share one of your own with all staff, open **⋯** above the slide and choose **Save as a Ready-Made Slide**. Only share slides without student names. Drawings and markers for how students feel never show a name on the class screen.

**A website or a sound on a slide.** Click **Add a Website** or **Add a Sound** under the slide. The website opens in a new tab, and your school's filter still applies. A sound is an MP3, M4A or WAV file of up to 20 MB.

**Practice first.**$md$),
'**Organize and share.**', $md$**Older sessions.** The ClassPulse page lists every lesson you taught. Search by lesson or class. **Archive** takes one out of the list and keeps its results, and **Archived** is where you find it again.

**Organize and share.**$md$),
'**Recent Sessions**', '**Past Lessons**'),
  content_version = '0.88.0', updated_at = NOW()
WHERE slug = 'classpulse' AND position('**Ready-Made Slides.**' IN content) = 0;
