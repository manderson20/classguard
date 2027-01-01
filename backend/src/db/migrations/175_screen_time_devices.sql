-- Screen time from every type of device. See services/screenTime.js.
ALTER TABLE screen_time_intervals
  -- chromebook, mac, windows, linux or other
  ADD COLUMN IF NOT EXISTS device_type TEXT NOT NULL DEFAULT 'other',
  -- What measured it: 'chrome' (the extension) or 'mac' (the Mac app).
  ADD COLUMN IF NOT EXISTS source      TEXT NOT NULL DEFAULT 'chrome';
