-- Changing the address of this ClassHawk (services/siteMove.js). While a move is
-- under way, both addresses work and domain is the one that is given out.
ALTER TABLE tls_config
  ADD COLUMN IF NOT EXISTS move_from        TEXT,
  ADD COLUMN IF NOT EXISTS move_to          TEXT,
  ADD COLUMN IF NOT EXISTS move_started_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS move_switched_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS move_done        JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS last_move        JSONB;

-- The address that each device or person last used. Only written during a move.
CREATE TABLE IF NOT EXISTS address_uses (
  kind    TEXT        NOT NULL CHECK (kind IN ('chromebook', 'chrome', 'mac', 'pc', 'staff', 'zabbix', 'card')),
  who     TEXT        NOT NULL,
  address TEXT        NOT NULL,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (kind, who)
);
