-- App use, uptime and an own key for each Mac. See services/macAppUse.js.
ALTER TABLE mac_app_config ADD COLUMN IF NOT EXISTS app_use_mode TEXT NOT NULL DEFAULT 'always'
  CHECK (app_use_mode IN ('always', 'school_hours', 'off'));

ALTER TABLE mac_app_devices
  ADD COLUMN IF NOT EXISTS booted_at       TIMESTAMPTZ,
  -- SHA-256 of the key this Mac made for itself. The first key to arrive is
  -- kept, and nothing else can report as this Mac until an admin resets it.
  ADD COLUMN IF NOT EXISTS key_hash        TEXT,
  -- When something last reported as this Mac without its key.
  ADD COLUMN IF NOT EXISTS key_conflict_at TIMESTAMPTZ,
  -- The last batch of app use that was saved, so a repeat isn't counted twice.
  ADD COLUMN IF NOT EXISTS app_use_batch   TEXT;

CREATE TABLE IF NOT EXISTS mac_app_use (
  day           DATE    NOT NULL,  -- the Mac's own calendar day
  serial_number TEXT    NOT NULL,
  console_user  TEXT    NOT NULL,
  app_id        TEXT    NOT NULL,
  app_name      TEXT    NOT NULL,
  -- Who the Mac was assigned to at the time. NULL: nobody ClassGuard knows.
  user_id       UUID    REFERENCES users(id) ON DELETE CASCADE,
  seconds       INTEGER NOT NULL,
  PRIMARY KEY (day, serial_number, console_user, app_id)
);
CREATE INDEX IF NOT EXISTS mac_app_use_user_idx ON mac_app_use (user_id, day);
