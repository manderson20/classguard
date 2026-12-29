-- Automatic check of websites nobody has categorized (v0.37.0).
-- One row per site. "clear" rows only stop the same site from being checked
-- again for a while: they hold no student and are removed after 30 days.
CREATE TABLE IF NOT EXISTS site_reviews (
  id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  host          VARCHAR(253) NOT NULL UNIQUE,
  status        VARCHAR(10)  NOT NULL CHECK (status IN ('clear', 'review', 'blocked', 'allowed')),
  category_id   UUID         REFERENCES website_categories(id) ON DELETE SET NULL,
  score         SMALLINT     NOT NULL DEFAULT 0,
  reasons       JSONB        NOT NULL DEFAULT '[]',
  visits        INT          NOT NULL DEFAULT 1,
  -- The first student who opened it, and their screenshot. Never set on "clear".
  student_id    UUID         REFERENCES users(id) ON DELETE SET NULL,
  screenshot_id UUID         REFERENCES screenshots(id) ON DELETE SET NULL,
  decided_by    UUID         REFERENCES users(id) ON DELETE SET NULL,
  decided_at    TIMESTAMPTZ,  -- set only when a person decided
  first_seen_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  last_seen_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  checked_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_site_reviews_status ON site_reviews (status, last_seen_at DESC);

INSERT INTO settings (key, value) VALUES
  ('site_check_enabled', 'true'),
  ('site_check_level',   'balanced')
ON CONFLICT (key) DO NOTHING;
