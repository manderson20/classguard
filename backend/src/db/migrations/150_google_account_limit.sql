-- Per-policy limit on which Google accounts can be used on Google's sites.
-- Enforced by the Chrome extension (chrome-extension/src/lib/googleAccounts.js).
-- Off by default, so existing policies don't change until an admin opts in.
ALTER TABLE policies ADD COLUMN IF NOT EXISTS limit_google_accounts  BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE policies ADD COLUMN IF NOT EXISTS google_account_domains TEXT[]  NOT NULL DEFAULT '{}';
