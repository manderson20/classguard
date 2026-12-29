-- Account types a school adds itself, e.g. "Paraprofessional" (v0.35.0).
--
-- users.role stays what ClassGuard acts on: filtering, monitoring, locks and
-- built-in permissions all look at it. A custom type is a name on top of one of
-- those roles. base_role never changes after creation, so editing a type can't
-- quietly turn students into staff.
CREATE TABLE IF NOT EXISTS account_types (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(60) NOT NULL,
  description TEXT,
  base_role   VARCHAR(50) NOT NULL CHECK (base_role IN ('student', 'staff', 'teacher')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_account_types_name ON account_types (LOWER(name));

-- Deleting a type leaves its people with the role it was based on.
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_type_id UUID REFERENCES account_types(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_users_account_type ON users (account_type_id) WHERE account_type_id IS NOT NULL;
