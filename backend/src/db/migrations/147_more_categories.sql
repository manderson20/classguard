-- Five more website categories. None is blocked by default, so no policy
-- blocks anything new until someone chooses to.
INSERT INTO website_categories (slug, name, description, risk_level, is_blocked_default, sort_order)
SELECT v.slug, v.name, v.description, v.risk_level, false, v.sort_order
FROM (VALUES
  ('unblocked_games',  'Unblocked Games',       'Game sites and copies made to get around school filters', 'medium', 13),
  ('homework_answers', 'Homework Answers',      'Sites that give answers to homework, tests and essays',   'low',    22),
  ('music_sound',      'Music & Soundboards',   'Music streaming, lyrics and sound effects',               'low',    14),
  ('images_memes',     'Images & Memes',        'GIFs, memes, wallpapers and stock photos',                'low',    15),
  ('entertainment',    'Fun & Entertainment',   'Tier lists, prize wheels, fan fiction and comics',        'low',    15)
) AS v(slug, name, description, risk_level, sort_order)
ON CONFLICT (slug) DO NOTHING;
