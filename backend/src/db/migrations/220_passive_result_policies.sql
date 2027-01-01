-- Which policies would have blocked each site in passive mode: policy ids in
-- order, joined by commas, or 'blocklists' or 'none' (services/passiveMode.js).
-- Empty for results from before this was recorded. In the key, so that one visit
-- blocked by two policies still counts once.
ALTER TABLE passive_results ADD COLUMN IF NOT EXISTS policies TEXT NOT NULL DEFAULT '';
ALTER TABLE passive_results DROP CONSTRAINT IF EXISTS passive_results_pkey;
ALTER TABLE passive_results ADD PRIMARY KEY (day, source, host, reason, scope, policies);
