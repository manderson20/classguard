-- Users can hold any number of roles, and their permissions add together.
--
-- user_roles holds the EXTRA roles. The built-in Teacher/Admin/Super Admin role
-- still comes from users.role, so directory sync keeps working unchanged.
-- users.role gains the value 'staff': an account with nothing but its extra
-- roles. See services/permissions.js.
CREATE TABLE IF NOT EXISTS user_roles (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id    UUID NOT NULL REFERENCES custom_roles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX IF NOT EXISTS idx_user_roles_role ON user_roles(role_id);

-- Every permission this server has already handed out to the built-in roles,
-- so a new one is granted once and a removed one stays removed. Empty means
-- roles are still in the old format; services/roleSync.js converts them right
-- after the migrations run.
CREATE TABLE IF NOT EXISTS permission_keys_seen (
  permission_key VARCHAR(64) PRIMARY KEY,
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- users.custom_role_id is no longer read. It stays so that backups made by
-- older versions still restore (services/roleSync.js converts it).
COMMENT ON COLUMN users.custom_role_id IS 'Deprecated in v0.25: replaced by user_roles';
