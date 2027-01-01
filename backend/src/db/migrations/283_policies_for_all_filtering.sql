-- Google managed bookmarks as part of a policy (services/bookmarks.js), and which
-- websites of the District Allow List stay open in classes that limit websites.
ALTER TABLE policies ADD COLUMN IF NOT EXISTS allow_bookmarks BOOLEAN NOT NULL DEFAULT false;
-- Every policy but the District one starts out following the level above.
UPDATE policies SET inherits = array_append(inherits, 'managed_bookmarks') WHERE NOT 'managed_bookmarks' = ANY(inherits);

-- The ones an organizational unit has itself. A unit that isn't here has those of
-- the nearest one above it. No sites: they were cleared there.
CREATE TABLE IF NOT EXISTS managed_bookmarks (
  ou         TEXT PRIMARY KEY,
  sites      JSONB NOT NULL DEFAULT '[]',  -- [{ domain, urls }]
  synced_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- The list opened everything so far, so what is on it keeps doing that, also after
-- restoring an older backup. The Policies page adds new ones with it off.
ALTER TABLE allowlist_overrides ADD COLUMN IF NOT EXISTS in_lessons BOOLEAN NOT NULL DEFAULT true;
