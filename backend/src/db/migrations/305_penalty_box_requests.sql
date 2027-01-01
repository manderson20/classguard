-- Teachers ask for a student to be put in the Penalty Box, and someone with the
-- "Penalty Box Requests" permission decides. services/roleSync.js moves the
-- old "Penalty Box (Edit)" permission over.
CREATE TABLE IF NOT EXISTS penalty_box_requests (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id      UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_by    UUID        REFERENCES users(id) ON DELETE SET NULL,
  class_id        UUID        REFERENCES classes(id) ON DELETE SET NULL,
  reason          TEXT        NOT NULL,
  status          VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  requested_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by     UUID        REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at     TIMESTAMPTZ,
  answer_message  TEXT,       -- shown to the teacher who asked
  penalty_box_id  UUID        REFERENCES penalty_box(id) ON DELETE SET NULL
);

-- One waiting request per student, whoever asked.
CREATE UNIQUE INDEX IF NOT EXISTS penalty_box_requests_waiting ON penalty_box_requests (student_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS penalty_box_requests_asker ON penalty_box_requests (requested_by, requested_at DESC);
CREATE INDEX IF NOT EXISTS penalty_box_requests_placed ON penalty_box_requests (penalty_box_id);
