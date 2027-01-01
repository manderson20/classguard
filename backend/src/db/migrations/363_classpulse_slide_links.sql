-- Which slide in Google Slides a page came from, so that a lesson can be updated
-- after the presentation changes.
ALTER TABLE classpulse_pages ADD COLUMN IF NOT EXISTS google_presentation_id text;
ALTER TABLE classpulse_pages ADD COLUMN IF NOT EXISTS google_slide_id text;

-- The help article, where the school didn't change these sentences itself.
UPDATE kb_articles SET content = replace(content, 'or brings in a Google Slides deck as pictures and leaves your deck unchanged.',
  'or brings in a Google Slides deck as pictures and leaves your deck unchanged. If you change the deck later, choose **Update from Google Slides** there: every slide gets its new picture and keeps its questions, and new slides are added. Slides you deleted in Google Slides stay until you delete them in the lesson.'),
  content_version = '0.82.0', updated_at = NOW()
WHERE slug = 'classpulse' AND position('or brings in a Google Slides deck as pictures and leaves your deck unchanged.' IN content) > 0;
