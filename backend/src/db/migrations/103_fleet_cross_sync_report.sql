-- Fleet cross-sync hardening.
--
-- integration_devices.snipe_archived: Snipe-IT leaves Archived assets out of
-- GET /hardware unless asked for them, so snipeit.syncAssets() now makes a
-- second pass with status=Archived. Those rows count as "already in Snipe-IT"
-- for cross-sync (so it never re-creates them), but RADIUS and IPAM keep
-- ignoring them, as before.
ALTER TABLE integration_devices ADD COLUMN IF NOT EXISTS snipe_archived BOOLEAN NOT NULL DEFAULT false;

-- fleet_sync_log: one row per run, now with the full report (created, AUP
-- writes, tag writes, skipped with reasons, devices needing review, health
-- warnings) and counts for the history table.
ALTER TABLE fleet_sync_log ADD COLUMN IF NOT EXISTS run_trigger    VARCHAR(20) NOT NULL DEFAULT 'manual';
ALTER TABLE fleet_sync_log ADD COLUMN IF NOT EXISTS dry_run        BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE fleet_sync_log ADD COLUMN IF NOT EXISTS aup_filled     INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fleet_sync_log ADD COLUMN IF NOT EXISTS aup_corrected  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fleet_sync_log ADD COLUMN IF NOT EXISTS needs_review   INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fleet_sync_log ADD COLUMN IF NOT EXISTS report         JSONB;
CREATE INDEX IF NOT EXISTS idx_fleet_sync_log_run_at ON fleet_sync_log(run_at DESC);
