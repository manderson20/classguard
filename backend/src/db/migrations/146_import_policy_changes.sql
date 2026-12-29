-- The policy rules a website list import changed, to put back on undo:
-- [{ policy_id, category_id or domain, before, after }], null = no rule.
ALTER TABLE category_imports ADD COLUMN IF NOT EXISTS policy_changes JSONB NOT NULL DEFAULT '[]';

-- Categories a school added itself.
ALTER TABLE website_categories ADD COLUMN IF NOT EXISTS is_custom BOOLEAN NOT NULL DEFAULT false;
