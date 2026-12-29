-- Who still sees pictures the image check would blur, such as a medical class
-- studying anatomy. Each row names one class, group or student, and one site,
-- or every site when host is NULL.
CREATE TABLE IF NOT EXISTS picture_exceptions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id    UUID REFERENCES classes(id) ON DELETE CASCADE,
  group_id    UUID REFERENCES groups(id)  ON DELETE CASCADE,
  student_id  UUID REFERENCES users(id)   ON DELETE CASCADE,
  host        VARCHAR(255),
  reason      TEXT,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (num_nonnulls(class_id, group_id, student_id) = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS picture_exceptions_once
  ON picture_exceptions (COALESCE(class_id, group_id, student_id), COALESCE(host, ''));

-- A request can now be about blurred pictures instead of a blocked site, and a
-- teacher can make one for a class.
ALTER TABLE unblock_requests
  ADD COLUMN IF NOT EXISTS kind     VARCHAR(10) NOT NULL DEFAULT 'site' CHECK (kind IN ('site', 'pictures')),
  ADD COLUMN IF NOT EXISTS class_id UUID REFERENCES classes(id) ON DELETE CASCADE;

-- One waiting request per person, site and kind, and for each class.
DROP INDEX IF EXISTS unblock_requests_student_pending;
CREATE UNIQUE INDEX unblock_requests_student_pending
  ON unblock_requests (student_id, domain, kind, COALESCE(class_id, '00000000-0000-0000-0000-000000000000'))
  WHERE status = 'pending' AND student_id IS NOT NULL;
