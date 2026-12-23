-- Per-policy switches for the AI features inside Google Search. Enforced by the
-- Chrome extension (chrome-extension/src/lib/googleSearch.js): they share
-- www.google.com with normal search, so DNS can't tell them apart.
-- Off by default, so existing policies don't change until an admin opts in.
ALTER TABLE policies ADD COLUMN IF NOT EXISTS block_ai_overviews BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE policies ADD COLUMN IF NOT EXISTS block_ai_mode      BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE policies ADD COLUMN IF NOT EXISTS block_google_lens  BOOLEAN NOT NULL DEFAULT false;
