-- Live progress for System Updates: which step a node's update is on, when it
-- started, and when the node last reported (see services/updateRun.js).
ALTER TABLE update_schedule
  ADD COLUMN IF NOT EXISTS step        VARCHAR(30),
  ADD COLUMN IF NOT EXISTS started_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS progress_at TIMESTAMPTZ;
