-- What ClassGuard would have blocked while passive mode (or dry run) is on,
-- counted per site and day. Holds no students. Kept longer than dns_logs, so
-- months can be compared (services/passiveMode.js).
CREATE TABLE IF NOT EXISTS passive_results (
  day          DATE        NOT NULL,
  source       TEXT        NOT NULL,  -- chrome (pages), network (DNS lookups), mac (the Mac app's site filter)
  host         TEXT        NOT NULL,
  reason       TEXT        NOT NULL,
  scope        TEXT        NOT NULL,  -- anywhere, or school: only on the school network
  tried        INTEGER     NOT NULL DEFAULT 0,
  opened       INTEGER     NOT NULL DEFAULT 0,  -- chrome only: the page finished loading
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (day, source, host, reason, scope)
);

-- Classes whose students get real blocking while passive mode is on for the rest.
CREATE TABLE IF NOT EXISTS passive_test_classes (
  class_id  UUID        PRIMARY KEY REFERENCES classes(id) ON DELETE CASCADE,
  added_by  UUID        REFERENCES users(id) ON DELETE SET NULL,
  added_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
