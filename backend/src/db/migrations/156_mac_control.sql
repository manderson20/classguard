-- What teachers have turned on for their students' Macs right now. Rows end by
-- themselves, so a forgotten lock can't keep a student out of their Mac.
CREATE TABLE IF NOT EXISTS mac_screen_locks (
  student_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  message    TEXT,
  locked_by  TEXT, -- the name the student sees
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
-- 'waiting' until a new filter may replace the old one, 'restart' when macOS
-- wants a restart to finish that.
ALTER TABLE mac_app_devices ADD COLUMN IF NOT EXISTS filter_update       TEXT CHECK (filter_update IN ('waiting', 'restart'));
ALTER TABLE mac_app_devices ADD COLUMN IF NOT EXISTS filter_update_since TIMESTAMPTZ;

-- "Update now": the version an admin asked this Mac to install right away.
ALTER TABLE mac_app_devices ADD COLUMN IF NOT EXISTS update_version      TEXT;
ALTER TABLE mac_app_devices ADD COLUMN IF NOT EXISTS update_requested_at TIMESTAMPTZ;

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

-- Every code that was typed on a student's device. A Mac makes the id itself, so
-- that a report it sends twice counts once. staff_id is empty for a code that
-- didn't work.
CREATE TABLE IF NOT EXISTS staff_override_log (
  id            UUID PRIMARY KEY,
  place         TEXT NOT NULL CHECK (place IN ('mac_app', 'chrome')),
  system        TEXT CHECK (system IN ('cros', 'mac', 'win', 'linux')),
  serial_number TEXT,
  device_name   TEXT,
  ip            TEXT,
  student_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  staff_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  screen        TEXT NOT NULL CHECK (screen IN ('lock', 'setup')),
  ok            BOOLEAN NOT NULL,
  used_at       TIMESTAMPTZ NOT NULL,
  received_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_staff_override_log_used ON staff_override_log (used_at DESC);
CREATE INDEX IF NOT EXISTS idx_staff_override_log_student ON staff_override_log (student_id, used_at DESC);

-- Every lock on a student's screen and how it ended. ClassGuard never changes
-- or deletes these, apart from filling in the end and a year's retention.
-- admin_id: an admin who was viewing ClassGuard as that teacher.
CREATE TABLE IF NOT EXISTS screen_lock_history (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  staff_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  admin_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  class_id       UUID REFERENCES classes(id) ON DELETE SET NULL,
  class_name     TEXT,
  classpulse     BOOLEAN NOT NULL DEFAULT false,
  message        TEXT,
  devices        JSONB NOT NULL DEFAULT '[]', -- where the student was connected
  locked_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at       TIMESTAMPTZ,
  ended_how      TEXT,
  ended_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  ended_admin_id UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_screen_lock_history_locked  ON screen_lock_history (locked_at DESC);
CREATE INDEX IF NOT EXISTS idx_screen_lock_history_student ON screen_lock_history (student_id, locked_at DESC);

-- Locks from before this update. How they ended is only known when a teacher
-- clicked Unlock.
INSERT INTO screen_lock_history (student_id, staff_id, class_id, class_name, message, locked_at, ended_at, ended_how, ended_by)
SELECT a.student_id, a.teacher_id, a.class_id, c.name, a.detail, a.created_at,
       CASE WHEN a.next = 'unlock' THEN a.next_at END, CASE WHEN a.next = 'unlock' THEN 'teacher' ELSE 'unknown' END,
       CASE WHEN a.next = 'unlock' THEN a.next_by END
FROM (
  SELECT *, LEAD(action_type) OVER w AS next, LEAD(created_at) OVER w AS next_at, LEAD(teacher_id) OVER w AS next_by
  FROM teacher_actions WHERE action_type IN ('lock', 'unlock') AND student_id IS NOT NULL AND created_at > NOW() - INTERVAL '1 year'
  WINDOW w AS (PARTITION BY student_id ORDER BY created_at, id)
) a LEFT JOIN classes c ON c.id = a.class_id
WHERE a.action_type = 'lock' AND NOT EXISTS (SELECT 1 FROM screen_lock_history);
