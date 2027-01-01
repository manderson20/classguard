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

-- For any type of device, so that other apps can report the same way.
CREATE TABLE IF NOT EXISTS app_use (
  day           DATE    NOT NULL,  -- the device's own calendar day
  device_type   TEXT    NOT NULL DEFAULT 'mac',
  serial_number TEXT    NOT NULL,
  console_user  TEXT    NOT NULL,
  app_id        TEXT    NOT NULL,
  app_name      TEXT    NOT NULL,
  -- Who the device was assigned to at the time. NULL: nobody ClassGuard knows.
  user_id       UUID    REFERENCES users(id) ON DELETE CASCADE,
  -- In front, while someone was using the device.
  seconds            INTEGER NOT NULL,
  -- Open behind another app, while someone was using the device.
  background_seconds INTEGER NOT NULL DEFAULT 0,
  -- When it was in front, to the minute.
  in_front           TSTZMULTIRANGE NOT NULL DEFAULT '{}',
  PRIMARY KEY (day, serial_number, console_user, app_id)
);
CREATE INDEX IF NOT EXISTS app_use_user_idx ON app_use (user_id, day);

-- Screen time so far came from Chrome. The Mac app counts the whole Mac.
ALTER TABLE screen_time_intervals
  ADD COLUMN IF NOT EXISTS source        TEXT NOT NULL DEFAULT 'chrome' CHECK (source IN ('chrome', 'mac')),
  ADD COLUMN IF NOT EXISTS device_type   TEXT NOT NULL DEFAULT 'other',
  -- For a device that isn't in the devices table.
  ADD COLUMN IF NOT EXISTS serial_number TEXT;
