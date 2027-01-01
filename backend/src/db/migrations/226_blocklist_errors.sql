-- Why a blocklist's last download failed, like category_sources. Empty after a
-- download that worked. Zabbix reads whether it is set.
ALTER TABLE blocklist_sources ADD COLUMN IF NOT EXISTS last_error TEXT;
