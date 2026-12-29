-- Finding lost Macs. See services/macLocation.js.

ALTER TABLE mac_app_config
  -- The setup screen also waits for the Location permission.
  ADD COLUMN IF NOT EXISTS gate_location         BOOLEAN NOT NULL DEFAULT false,
  -- lost: only Macs marked lost report where they are. always: every Mac does.
  ADD COLUMN IF NOT EXISTS location_mode         TEXT    NOT NULL DEFAULT 'lost' CHECK (location_mode IN ('lost', 'always')),
  -- Who confirmed that "always" follows policy and law and that families were
  -- told. Kept as text so it outlives the account.
  ADD COLUMN IF NOT EXISTS location_confirmed_by TEXT,
  ADD COLUMN IF NOT EXISTS location_confirmed_at TIMESTAMPTZ;

-- granted, denied, not_asked, or services_off for the whole Mac. NULL: the
-- app is too old to say.
ALTER TABLE mac_app_devices ADD COLUMN IF NOT EXISTS location_status TEXT;

-- One row each time a Mac is marked lost. Open until found_at is set.
CREATE TABLE IF NOT EXISTS mac_lost_reports (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  serial_number TEXT        NOT NULL,
  note          TEXT,
  lost_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lost_by       TEXT        NOT NULL,
  found_at      TIMESTAMPTZ,
  found_by      TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS mac_lost_reports_open ON mac_lost_reports (serial_number) WHERE found_at IS NULL;

-- A lost Mac keeps a trail, tied to its report. In "always" mode a Mac that
-- isn't lost has a single row, its latest place, with no report.
CREATE TABLE IF NOT EXISTS mac_locations (
  id            BIGSERIAL        PRIMARY KEY,
  serial_number TEXT             NOT NULL,
  report_id     UUID             REFERENCES mac_lost_reports(id) ON DELETE CASCADE,
  latitude      DOUBLE PRECISION NOT NULL,
  longitude     DOUBLE PRECISION NOT NULL,
  accuracy_m    INTEGER          NOT NULL,
  ip            TEXT,
  measured_at   TIMESTAMPTZ      NOT NULL,
  received_at   TIMESTAMPTZ      NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS mac_locations_latest ON mac_locations (serial_number) WHERE report_id IS NULL;
CREATE INDEX IF NOT EXISTS mac_locations_trail ON mac_locations (serial_number, measured_at DESC);
