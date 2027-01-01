-- My Classes and the class page: co-teachers, archiving, combining classes,
-- student groups, and what a class was last started with.

-- More teachers for a class, besides classes.teacher_id.
CREATE TABLE IF NOT EXISTS class_teachers (
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by uuid REFERENCES users(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_class_teachers_user ON class_teachers (user_id);
CREATE INDEX IF NOT EXISTS idx_classes_teacher ON classes (teacher_id);

-- Everyone who teaches a class. Every check for "their own class" reads this.
CREATE OR REPLACE VIEW class_staff AS
  SELECT id AS class_id, teacher_id AS user_id FROM classes WHERE teacher_id IS NOT NULL
  UNION
  SELECT class_id, user_id FROM class_teachers;

-- is_active belongs to the roster syncs, which turn it back on every night, so
-- archiving has its own column. A combined class is archived and its students
-- are kept in the class it went into.
ALTER TABLE classes ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE classes ADD COLUMN IF NOT EXISTS merged_into uuid REFERENCES classes(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE classes ADD COLUMN IF NOT EXISTS start_filter_id uuid REFERENCES teacher_scenes(id) ON DELETE SET NULL;
ALTER TABLE classes ADD COLUMN IF NOT EXISTS start_ends text;  -- 'bell', 'open' or a number of minutes
CREATE INDEX IF NOT EXISTS idx_classes_merged_into ON classes (merged_into) WHERE merged_into IS NOT NULL;

CREATE TABLE IF NOT EXISTS class_groups (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id   uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, class_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS class_groups_name ON class_groups (class_id, LOWER(name));
-- A student who leaves the class leaves its groups.
CREATE TABLE IF NOT EXISTS class_group_members (
  group_id   uuid NOT NULL,
  class_id   uuid NOT NULL,
  student_id uuid NOT NULL,
  PRIMARY KEY (group_id, student_id),
  FOREIGN KEY (group_id, class_id) REFERENCES class_groups (id, class_id) ON DELETE CASCADE,
  FOREIGN KEY (class_id, student_id) REFERENCES class_members (class_id, student_id) ON DELETE CASCADE
);
