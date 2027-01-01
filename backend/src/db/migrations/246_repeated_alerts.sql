-- The same student and the same subject within ten minutes is one alert, which
-- counts how often it happened again.
ALTER TABLE screenshots ADD COLUMN IF NOT EXISTS repeats        INTEGER NOT NULL DEFAULT 0;
ALTER TABLE screenshots ADD COLUMN IF NOT EXISTS last_repeat_at TIMESTAMPTZ;
