-- My Filters grow from a list of allowed websites into everything a teacher
-- sets for a class, and can be shared. The table keeps its older name,
-- teacher_scenes.
ALTER TABLE teacher_scenes
  ADD COLUMN IF NOT EXISTS kind               TEXT NOT NULL DEFAULT 'allow' CHECK (kind IN ('allow', 'block')),
  ADD COLUMN IF NOT EXISTS blocked_domains    JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS blocked_categories JSONB NOT NULL DEFAULT '[]', -- website_categories.slug
  ADD COLUMN IF NOT EXISTS open_urls          JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS max_tabs           INT CHECK (max_tabs BETWEEN 1 AND 50),
  ADD COLUMN IF NOT EXISTS mac_apps           JSONB NOT NULL DEFAULT '[]', -- [{ id, name }]
  -- A teacher asked for it to become a school filter, and what came of it.
  ADD COLUMN IF NOT EXISTS suggested          TEXT CHECK (suggested IN ('waiting', 'added', 'declined'));

-- A school filter belongs to no one, so it stays when a teacher leaves.
ALTER TABLE teacher_scenes ALTER COLUMN teacher_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS teacher_scenes_school_name ON teacher_scenes (name) WHERE teacher_id IS NULL;

CREATE TABLE IF NOT EXISTS teacher_scene_shares (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  scene_id   UUID        NOT NULL REFERENCES teacher_scenes(id) ON DELETE CASCADE,
  user_id    UUID        REFERENCES users(id) ON DELETE CASCADE,
  group_id   UUID        REFERENCES groups(id) ON DELETE CASCADE,
  can_edit   BOOLEAN     NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (num_nonnulls(user_id, group_id) = 1),
  UNIQUE (scene_id, user_id),
  UNIQUE (scene_id, group_id)
);
CREATE INDEX IF NOT EXISTS idx_teacher_scene_shares_user  ON teacher_scene_shares (user_id);
CREATE INDEX IF NOT EXISTS idx_teacher_scene_shares_group ON teacher_scene_shares (group_id);

-- A class keeps its own copy of the filter it runs with, so changing or
-- deleting the filter doesn't change a class that is going on.
ALTER TABLE lesson_sessions
  ADD COLUMN IF NOT EXISTS blocked_domains    JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS blocked_categories JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS open_urls          JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS max_tabs           INT,
  ADD COLUMN IF NOT EXISTS mac_apps           JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS filter_id          UUID REFERENCES teacher_scenes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS filter_name        TEXT;

ALTER TABLE lesson_sessions DROP CONSTRAINT IF EXISTS lesson_sessions_restriction_mode_check;
ALTER TABLE lesson_sessions ADD CONSTRAINT lesson_sessions_restriction_mode_check
  CHECK (restriction_mode IN ('focus', 'block', 'monitor'));
