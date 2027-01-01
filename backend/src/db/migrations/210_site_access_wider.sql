-- An approved unblock request can also open a site for everyone on a policy, or
-- for the whole district.
ALTER TABLE site_access
  ADD COLUMN IF NOT EXISTS policy_id UUID REFERENCES policies(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS district  BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reason    TEXT;

ALTER TABLE site_access DROP CONSTRAINT IF EXISTS site_access_check;
ALTER TABLE site_access ADD CONSTRAINT site_access_check
  CHECK (num_nonnulls(class_id, group_id, student_id, policy_id) = CASE WHEN district THEN 0 ELSE 1 END);

-- The zero id stands for the district.
DROP INDEX IF EXISTS site_access_once;
CREATE UNIQUE INDEX site_access_once ON site_access
  (COALESCE(class_id, group_id, student_id, policy_id, '00000000-0000-0000-0000-000000000000'), host);
