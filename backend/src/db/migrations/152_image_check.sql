-- Blurring pornographic pictures (v0.40.0). The picture is never stored: only
-- how many were blurred on a site, the strongest match and the first page.
ALTER TABLE site_reviews
  ADD COLUMN IF NOT EXISTS image_hits       INT          NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS image_score      SMALLINT,     -- percent
  ADD COLUMN IF NOT EXISTS image_page       VARCHAR(500), -- path only, no query
  ADD COLUMN IF NOT EXISTS image_flagged_at TIMESTAMPTZ,
  -- false: a person decided pictures on this site are fine
  ADD COLUMN IF NOT EXISTS blur_images      BOOLEAN      NOT NULL DEFAULT true;

INSERT INTO settings (key, value) VALUES
  ('image_check_enabled', 'true'),
  ('image_check_level',   'balanced')
ON CONFLICT (key) DO NOTHING;
