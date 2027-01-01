-- Settings a policy takes from the level above it (services/policyLevels.js),
-- by name. Only used once Policy Inheritance is switched on.
ALTER TABLE policies ADD COLUMN IF NOT EXISTS inherits TEXT[] NOT NULL DEFAULT '{}';
