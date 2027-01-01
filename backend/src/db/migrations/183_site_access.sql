-- Blocked sites opened for one class, group or person by approving an unblock
-- request. expires_at NULL means until someone closes it.
CREATE TABLE IF NOT EXISTS site_access (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id    UUID REFERENCES classes(id) ON DELETE CASCADE,
  group_id    UUID REFERENCES groups(id)  ON DELETE CASCADE,
  student_id  UUID REFERENCES users(id)   ON DELETE CASCADE,
  host        VARCHAR(255) NOT NULL,
  expires_at  TIMESTAMPTZ,
  request_id  UUID REFERENCES unblock_requests(id) ON DELETE SET NULL,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (num_nonnulls(class_id, group_id, student_id) = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS site_access_once
  ON site_access (COALESCE(class_id, group_id, student_id), host);
CREATE INDEX IF NOT EXISTS site_access_student ON site_access (student_id);
