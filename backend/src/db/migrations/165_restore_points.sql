-- Work for infrastructure/restore-points: the Backup & Restore page adds a row
-- and the primary server's update-watcher carries it out. The restore points
-- themselves are files on the server, not rows, because a restore replaces
-- this database.
CREATE TABLE IF NOT EXISTS restore_point_tasks (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         VARCHAR(10) NOT NULL CHECK (kind IN ('create', 'restore', 'delete')),
  point_id     VARCHAR(20),
  version      VARCHAR(50),
  note         TEXT,
  status       VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'failed')),
  step         VARCHAR(30),
  error        TEXT,
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at   TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);

-- One at a time.
CREATE UNIQUE INDEX IF NOT EXISTS restore_point_tasks_one_active
  ON restore_point_tasks ((true)) WHERE status IN ('pending', 'in_progress');
