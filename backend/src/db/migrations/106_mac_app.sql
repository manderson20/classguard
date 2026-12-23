-- ClassGuard for Mac: the app's settings, and each Mac's check-ins. The
-- installer itself ships with the server. See services/macApp.js.

CREATE TABLE IF NOT EXISTS mac_app_config (
  id                BOOLEAN     PRIMARY KEY DEFAULT true CHECK (id),
  -- NULL: use the domain from tls_config.
  server_url        TEXT,
  -- NULL: use the block page's school name.
  organization_name TEXT,
  gate_enabled      BOOLEAN     NOT NULL DEFAULT false,
  unlock_code_hash  TEXT,
  -- Sent by each Mac when it checks in. It only lets a Mac report its status
  -- and read these settings.
  enrollment_key    TEXT        NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO mac_app_config (id) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS mac_app_devices (
  serial_number    TEXT        PRIMARY KEY,
  computer_name    TEXT,
  console_user     TEXT,
  os_version       TEXT,
  app_version      TEXT,
  screen_recording BOOLEAN,     -- NULL: the Mac could not tell
  has_profile      BOOLEAN     NOT NULL DEFAULT false,
  last_ip          TEXT,
  first_seen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
