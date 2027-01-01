-- The Google Classroom sync matches classes by their Classroom id, which needs
-- this rule. Without it every sync stopped at the first course (v0.56.5).
--
-- If several classes share an id, the oldest keeps it. The others stay, with
-- their students, as classes the sync no longer touches.
UPDATE classes SET google_classroom_id = NULL WHERE google_classroom_id = '';
UPDATE classes c SET google_classroom_id = NULL
FROM (SELECT id, row_number() OVER (PARTITION BY google_classroom_id ORDER BY created_at, id) AS place
      FROM classes WHERE google_classroom_id IS NOT NULL) ranked
WHERE ranked.id = c.id AND ranked.place > 1;

CREATE UNIQUE INDEX IF NOT EXISTS classes_google_classroom_id_key ON classes (google_classroom_id);
