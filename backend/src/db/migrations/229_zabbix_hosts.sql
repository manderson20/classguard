-- Zabbix hosts that read /metrics/system, so that one of them raises the alarms
-- when the template is on several (services/zabbixHosts.js).
CREATE TABLE IF NOT EXISTS zabbix_hosts (
  source       TEXT NOT NULL,                       -- the Zabbix server's address
  host         TEXT NOT NULL,                       -- the host's name in Zabbix
  rank         INTEGER NOT NULL,
  first_seen   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  asking_since TIMESTAMPTZ NOT NULL DEFAULT NOW(),  -- without a break of 5 minutes
  seen_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (source, host)
);
