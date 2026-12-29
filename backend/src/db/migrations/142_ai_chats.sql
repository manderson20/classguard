-- AI chats read by the Chrome extension on AI websites (ChatGPT, Gemini, ...),
-- for students and staff. Nothing is recorded until an admin turns it on under
-- AI Chats > Settings, separately for students and staff.
--
-- What people typed and what the AI answered is encrypted by the app before it
-- is stored (services/secretBox.js). Level and category are readable, so the
-- list and the clean-up job work without opening any text.
CREATE TABLE ai_conversations (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Which of the two groups the person was in when it was recorded. Decides
  -- who may read it, so a student who later gets a staff account doesn't move
  -- their old chats to the staff reviewers.
  audience       VARCHAR(10) NOT NULL CHECK (audience IN ('student', 'staff')),
  service        VARCHAR(40) NOT NULL,
  client_key     VARCHAR(64) NOT NULL,   -- made by the extension, one per chat
  external_id    VARCHAR(200),           -- the site's own id from the address, once it has one
  level          VARCHAR(10) CHECK (level IN ('review', 'urgent')),   -- NULL = nothing flagged
  category       VARCHAR(40),
  status         VARCHAR(12) CHECK (status IN ('new', 'follow_up', 'resolved', 'no_concern')),
  review_note    TEXT,                   -- encrypted
  reviewed_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at    TIMESTAMPTZ,
  notified_at    TIMESTAMPTZ,
  started_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, service, client_key)
);

CREATE UNIQUE INDEX idx_ai_conversations_external
  ON ai_conversations (user_id, service, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX idx_ai_conversations_last ON ai_conversations (audience, last_at DESC);
CREATE INDEX idx_ai_conversations_open ON ai_conversations (audience, level) WHERE status = 'new';

CREATE TABLE ai_chat_turns (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  client_id       UUID NOT NULL,         -- lets the extension send the same turn again as the reply grows
  prompt          TEXT NOT NULL,         -- encrypted
  reply           TEXT,                  -- encrypted
  -- waiting: still being written. missing: the extension couldn't read one.
  -- unsupported: only prompts are read on this service.
  reply_state     VARCHAR(12) NOT NULL DEFAULT 'waiting'
                  CHECK (reply_state IN ('waiting', 'done', 'missing', 'unsupported')),
  level           VARCHAR(10) CHECK (level IN ('review', 'urgent')),
  category        VARCHAR(40),
  reasons         TEXT,                  -- encrypted JSON: which rule, and the words that matched
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (conversation_id, client_id)
);
CREATE INDEX idx_ai_chat_turns_conversation ON ai_chat_turns (conversation_id, created_at);
CREATE INDEX idx_ai_chat_turns_created ON ai_chat_turns (created_at);

-- Opening, reviewing and deleting a chat goes in the same tamper-proof log as
-- live view and screenshots.
ALTER TABLE device_view_audit DROP CONSTRAINT IF EXISTS device_view_audit_action_check;
ALTER TABLE device_view_audit ADD CONSTRAINT device_view_audit_action_check CHECK (action IN (
  'live_view_started', 'live_view_stopped', 'screenshot_viewed', 'screenshot_list_viewed',
  'ai_chat_viewed', 'ai_chat_reviewed', 'ai_chat_deleted'
));
