-- UDP port each NAS listens on for RADIUS Disconnect-Requests (RFC 5176).
-- 3799 is the standard port; some vendors use 1700.
ALTER TABLE radius_nas ADD COLUMN IF NOT EXISTS coa_port INTEGER NOT NULL DEFAULT 3799
  CHECK (coa_port BETWEEN 1 AND 65535);
