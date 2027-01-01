-- What kind of problem last_error is: 'failed' (nothing was synced) or
-- 'skipped' (some people were left out). Zabbix has an alarm for each.
ALTER TABLE oneroster_sources ADD COLUMN IF NOT EXISTS last_error_kind TEXT;
