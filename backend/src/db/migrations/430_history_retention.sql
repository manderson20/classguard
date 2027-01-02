-- How long browsing history and website lookups are kept is now a setting. See
-- services/historyRetention.js. Until now the database deleted them by itself
-- after 90 days, or after the time someone gave it with the commands that were
-- in the help article. Whatever was in force stays, rounded up to a choice on the
-- page, and the first cleanup waits 7 days, so that there is time to choose.
DO $$
DECLARE
  days NUMERIC;
  api  NUMERIC;
BEGIN
  -- The longest of the two. A table without a limit was kept forever. One day off,
  -- because the database counts a year as 365.25 days.
  SELECT CASE WHEN COUNT(*) < 2 THEN 0 ELSE MAX(EXTRACT(EPOCH FROM (config->>'drop_after')::interval) / 86400 - 1) END INTO days
    FROM timescaledb_information.jobs
   WHERE proc_name = 'policy_retention' AND hypertable_name IN ('dns_logs', 'browser_history');
  SELECT value::numeric INTO api FROM settings WHERE key = 'dns_log_retention_days' AND value ~ '^[1-9][0-9]{0,5}$';
  IF api IS NOT NULL AND (days = 0 OR api < days) THEN days := api; END IF;

  INSERT INTO settings (key, value, updated_at) VALUES
    ('history_keep_days', CASE WHEN days = 0 OR days > 1095 THEN '0' WHEN days <= 90 THEN '90' WHEN days <= 180 THEN '180'
                               WHEN days <= 365 THEN '365' WHEN days <= 730 THEN '730' ELSE '1095' END, NOW()),
    ('history_cleanup_from', to_char((NOW() + INTERVAL '7 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), NOW())
  ON CONFLICT (key) DO NOTHING;
  DELETE FROM settings WHERE key = 'dns_log_retention_days';
END $$;

SELECT remove_retention_policy('dns_logs', if_exists => TRUE);
SELECT remove_retention_policy('browser_history', if_exists => TRUE);
