-- A role can be given for only some schools or Google OUs (v0.80.0).
-- See services/places.js.
--
-- A row in role_limits means the role is limited for this person, and
-- role_places says to what. They are two tables so that a limit whose school was
-- deleted covers nobody, and never everybody.
CREATE TABLE IF NOT EXISTS role_limits (
  user_id    UUID        NOT NULL REFERENCES users(id)        ON DELETE CASCADE,
  role_id    UUID        NOT NULL REFERENCES custom_roles(id) ON DELETE CASCADE,
  created_by UUID        REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX IF NOT EXISTS idx_role_limits_role ON role_limits(role_id);

-- One school or one OU with everything below it. A deleted school leaves its name
-- behind, so that the page can say what is missing.
CREATE TABLE IF NOT EXISTS role_places (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   UUID NOT NULL,
  role_id   UUID NOT NULL,
  school_id UUID REFERENCES schools(id) ON DELETE SET NULL,
  ou        TEXT CHECK (ou LIKE '/_%'),
  name      TEXT NOT NULL,
  FOREIGN KEY (user_id, role_id) REFERENCES role_limits(user_id, role_id) ON DELETE CASCADE,
  CHECK (school_id IS NULL OR ou IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_role_places_role ON role_places(user_id, role_id);
CREATE INDEX IF NOT EXISTS idx_role_places_school ON role_places(school_id);
