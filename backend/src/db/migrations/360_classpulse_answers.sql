-- Draw, Drag, Number and Poll in ClassPulse. Answers use the columns that 091 already has.

-- Drawings a teacher chose to show on the class screen. Until then it shows only how many are in.
ALTER TABLE classpulse_sessions ADD COLUMN IF NOT EXISTS board_question_ids UUID[] NOT NULL DEFAULT '{}';

-- What a question counts for. Empty: it isn't graded.
ALTER TABLE classpulse_questions ADD COLUMN IF NOT EXISTS points NUMERIC(6,2) CHECK (points > 0);

-- The switch for drawings couldn't be turned on before, but saving the page stored it as off.
INSERT INTO settings (key, value, updated_at) VALUES ('classpulse_drawing_enabled', 'true', NOW())
ON CONFLICT (key) DO UPDATE SET value = 'true', updated_at = NOW();
