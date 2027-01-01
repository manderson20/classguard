-- What teachers have turned on for their students' Macs right now. Rows end by
-- themselves, so a forgotten lock can't keep a student out of their Mac.
CREATE TABLE IF NOT EXISTS mac_screen_locks (
  student_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  message    TEXT,
  locked_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS mac_app_blocks (
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id     TEXT NOT NULL,
  app_name   TEXT NOT NULL,
  class_id   UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  blocked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (student_id, class_id, app_id)
);
CREATE INDEX IF NOT EXISTS idx_mac_app_blocks_class ON mac_app_blocks (class_id);

-- Off by default: closes browsers other than Chrome on students' Macs, where
-- the ClassGuard extension can't filter.
ALTER TABLE mac_app_config ADD COLUMN IF NOT EXISTS chrome_only BOOLEAN NOT NULL DEFAULT false;

-- Off by default: also filters site names in every app on students' Macs. Macs
-- need the profile that is downloaded while it is on. The filter reports to the
-- server itself; what keeps it from starting comes from the app.
ALTER TABLE mac_app_config  ADD COLUMN IF NOT EXISTS site_filter BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE mac_app_devices ADD COLUMN IF NOT EXISTS site_filter_seen_at TIMESTAMPTZ;
ALTER TABLE mac_app_devices ADD COLUMN IF NOT EXISTS site_filter_error   TEXT;

-- The profile that was downloaded last, so the page can say when to download it
-- again. The number goes up when a download differs from the one before.
ALTER TABLE mac_app_config ADD COLUMN IF NOT EXISTS profile_number        INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mac_app_config ADD COLUMN IF NOT EXISTS profile_hash          TEXT;
ALTER TABLE mac_app_config ADD COLUMN IF NOT EXISTS profile_downloaded_at TIMESTAMPTZ;

-- Every staff member's own override code. code_hash is a slow hash and unique,
-- so no two people ever share a code. The code itself is encrypted, for showing it
-- to its owner. These replace the one shared code in mac_app_config.unlock_code_hash,
-- which nothing reads any more.
ALTER TABLE mac_app_config ADD COLUMN IF NOT EXISTS override_salt TEXT NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', '');
CREATE TABLE IF NOT EXISTS staff_override_codes (
  code_hash   TEXT PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_sealed TEXT,
  is_on       BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  replaced_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_override_codes_current ON staff_override_codes (user_id) WHERE replaced_at IS NULL;

-- Every code that was typed on a Mac. The Mac makes the id, so that a report it
-- sends twice counts once. staff_id is empty for a code that didn't work.
CREATE TABLE IF NOT EXISTS mac_override_log (
  id            UUID PRIMARY KEY,
  serial_number TEXT NOT NULL,
  student_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  staff_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  screen        TEXT NOT NULL CHECK (screen IN ('lock', 'setup')),
  ok            BOOLEAN NOT NULL,
  used_at       TIMESTAMPTZ NOT NULL,
  received_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mac_override_log_used ON mac_override_log (used_at DESC);
