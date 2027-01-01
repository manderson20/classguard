-- ClassGuard for Windows and Linux. Those PCs share the tables of the Mac app, so
-- that locks, blocks, override codes and app use work the same in a mixed
-- class. See services/pcApp.js.
ALTER TABLE mac_app_devices
  ADD COLUMN IF NOT EXISTS system TEXT NOT NULL DEFAULT 'mac' CHECK (system IN ('mac', 'windows', 'linux')),
  -- PCs are often shared, so they report who signed in. NULL: nobody, or someone
  -- ClassGuard doesn't know. Macs go by who they're assigned to.
  ADD COLUMN IF NOT EXISTS signed_in_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  -- Signed in, but surely not the person the PC is assigned to: an
  -- administrator, or an email address that ClassGuard doesn't know.
  ADD COLUMN IF NOT EXISTS signed_in_other BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS administrator BOOLEAN NOT NULL DEFAULT false,
  -- Why the app can't work on this PC.
  ADD COLUMN IF NOT EXISTS problem TEXT;

-- The server address, school name and "App use" are those of the Mac app.
CREATE TABLE IF NOT EXISTS pc_app_config (
  id             BOOLEAN     PRIMARY KEY DEFAULT true CHECK (id),
  enrollment_key TEXT        NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  auto_update    BOOLEAN     NOT NULL DEFAULT true,
  chrome_only    BOOLEAN     NOT NULL DEFAULT false,
  -- Also find a student by the name they sign in to the PC with, when that is
  -- the same as the part of their email before the @.
  match_names    BOOLEAN     NOT NULL DEFAULT false,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO pc_app_config (id) VALUES (true) ON CONFLICT DO NOTHING;

ALTER TABLE screen_time_intervals DROP CONSTRAINT IF EXISTS screen_time_intervals_source_check;
ALTER TABLE screen_time_intervals ADD CONSTRAINT screen_time_intervals_source_check
  CHECK (source IN ('chrome', 'mac', 'windows', 'linux')) NOT VALID;
