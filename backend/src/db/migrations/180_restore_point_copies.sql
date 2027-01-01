-- What each standby server has copied of the primary's restore points. The
-- standby's host writes its own row (infrastructure/restore-points, report()),
-- at least once a minute while it can reach the primary.
CREATE TABLE IF NOT EXISTS restore_point_copies (
  node_id      VARCHAR(255) PRIMARY KEY,
  points       JSONB NOT NULL DEFAULT '[]',
  state        VARCHAR(10) NOT NULL CHECK (state IN ('ok', 'copying', 'failed')),
  point_id     VARCHAR(20),
  copied_bytes BIGINT NOT NULL DEFAULT 0,
  error        TEXT,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
