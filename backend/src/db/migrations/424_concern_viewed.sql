-- After migration 420, which sets this list too.
ALTER TABLE device_view_audit DROP CONSTRAINT IF EXISTS device_view_audit_action_check;
ALTER TABLE device_view_audit ADD CONSTRAINT device_view_audit_action_check CHECK (action IN (
  'live_view_started', 'live_view_stopped', 'screenshot_viewed', 'screenshot_list_viewed',
  'ai_chat_viewed', 'ai_chat_reviewed', 'ai_chat_deleted', 'history_exported', 'concern_viewed'
));
