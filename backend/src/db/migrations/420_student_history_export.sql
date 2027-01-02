-- Export of one student's browsing history (0.95.0).

-- A page that was closed left the same kind of row as one that was opened. NULL in
-- rows from before this column: not known.
ALTER TABLE browser_history ADD COLUMN IF NOT EXISTS closed BOOLEAN;

ALTER TABLE device_view_audit DROP CONSTRAINT IF EXISTS device_view_audit_action_check;
ALTER TABLE device_view_audit ADD CONSTRAINT device_view_audit_action_check CHECK (action IN (
  'live_view_started', 'live_view_stopped', 'screenshot_viewed', 'screenshot_list_viewed',
  'ai_chat_viewed', 'ai_chat_reviewed', 'ai_chat_deleted', 'history_exported'
));
