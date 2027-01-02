-- Flashcards in ClassPulse. A set of cards is a lesson of another kind, so it has
-- the same library, folders, sharing, classes and practice runs.
ALTER TABLE classpulse_lessons ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'slides' CHECK (kind IN ('slides', 'cards'));
-- The languages that the two sides are read aloud in
ALTER TABLE classpulse_lessons ADD COLUMN IF NOT EXISTS term_language text NOT NULL DEFAULT 'en-US';
ALTER TABLE classpulse_lessons ADD COLUMN IF NOT EXISTS meaning_language text NOT NULL DEFAULT 'en-US';

CREATE TABLE IF NOT EXISTS classpulse_cards (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lesson_id  uuid NOT NULL REFERENCES classpulse_lessons(id) ON DELETE CASCADE,
  position   integer NOT NULL,
  term       text NOT NULL,
  meaning    text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_classpulse_cards_lesson ON classpulse_cards (lesson_id, position);

-- What the class does with the cards: write examples, or practice them
ALTER TABLE classpulse_sessions ADD COLUMN IF NOT EXISTS cards_step text NOT NULL DEFAULT 'practice' CHECK (cards_step IN ('examples', 'practice'));

-- person: the student, or a made-up one in a practice run
CREATE TABLE IF NOT EXISTS classpulse_card_progress (
  session_id uuid NOT NULL REFERENCES classpulse_sessions(id) ON DELETE CASCADE,
  card_id    uuid NOT NULL REFERENCES classpulse_cards(id) ON DELETE CASCADE,
  person     uuid NOT NULL,
  known      boolean NOT NULL,
  missed     integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, card_id, person)
);
CREATE INDEX IF NOT EXISTS idx_classpulse_card_progress_card ON classpulse_card_progress (card_id);

CREATE TABLE IF NOT EXISTS classpulse_card_examples (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES classpulse_sessions(id) ON DELETE CASCADE,
  card_id    uuid NOT NULL REFERENCES classpulse_cards(id) ON DELETE CASCADE,
  person     uuid NOT NULL,
  words      text,
  drawing    jsonb,
  shown      boolean NOT NULL DEFAULT false, -- the teacher put it on the card, for everyone
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, card_id, person)
);
CREATE INDEX IF NOT EXISTS idx_classpulse_card_examples_card ON classpulse_card_examples (card_id);

UPDATE kb_articles SET content = replace(content, '**Without a class.**', $md$**Flashcards.** Click **New Flashcards** in the Lesson Library. Type the cards, or click **Paste a List** and paste two columns from a Google Sheet. Practice and start a set like any lesson.
- **Practice the Cards:** students turn the cards over and mark the ones they know. Cards they miss come back until they know them, and you see how many students know each card.
- **Write Examples:** students write or draw an example for a card. Click **Put on the Card** to show one to the class on the back of it, without the name.
- **Make a Quiz** makes a new lesson with a multiple choice question for each card.
- The speaker button reads a card aloud. Choose the languages above the cards. It is only there when the device has its own voice for that language.

**Without a class.**$md$),
  content_version = '0.83.0', updated_at = NOW()
WHERE slug = 'classpulse' AND position('**Without a class.**' IN content) > 0;
