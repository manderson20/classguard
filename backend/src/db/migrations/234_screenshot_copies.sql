-- What each standby server says about its copies of the screenshot pictures.
CREATE TABLE IF NOT EXISTS screenshot_copies (
  node_id       TEXT PRIMARY KEY,
  total         INTEGER NOT NULL DEFAULT 0,
  missing       INTEGER NOT NULL DEFAULT 0,
  gone          INTEGER NOT NULL DEFAULT 0, -- no server has them any more
  problem       TEXT,
  missing_since TIMESTAMPTZ,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Pictures of deleted screenshots, which every server still has to remove.
-- Filled by the database, so it can't be forgotten where rows are deleted.
-- Going back to a restore point replaces the tables without deleting rows, so
-- it never removes a picture.
CREATE TABLE IF NOT EXISTS screenshot_deletions (
  file_path  TEXT PRIMARY KEY,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE OR REPLACE FUNCTION note_screenshot_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO screenshot_deletions (file_path) VALUES (OLD.file_path)
  ON CONFLICT (file_path) DO UPDATE SET deleted_at = NOW();
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS screenshot_deleted ON screenshots;
CREATE TRIGGER screenshot_deleted AFTER DELETE ON screenshots FOR EACH ROW EXECUTE FUNCTION note_screenshot_deletion();

-- Only replaces shipped text.
UPDATE kb_articles SET content_version = '0.67.0', updated_at = NOW(), content = replace(replace(replace(replace(replace(content,
  '- The scheduled encrypted backups below aren''t copied to other servers.',
  '- Screenshots are copied too, within a minute or two. The **Screenshots** column shows how many each server has.
- The scheduled encrypted backups below aren''t copied to other servers.'),
  '- Activity history, such as browser history, DNS logs, screenshots, chat, reports and audit logs. A full copy of the database keeps these, except screenshots and chat files.',
  '- Activity history, such as browser history, DNS logs, chat, reports and audit logs. A full copy of the database keeps these, except screenshots and chat files. Screenshots are in a file of their own, see below.'),
  'Restore is **fresh-server-only by design**',
  '**Screenshots** go into a second encrypted file with the same passphrase, made together with each scheduled backup. Only the newest two are kept, because each one holds all of them and can be large. Pictures of blocked pages that nobody started to review are left out. Download this file as well.

Restore is **fresh-server-only by design**'),
  '5. Run your syncs, and add the standby server again if you had one.',
  '5. Restore the screenshots file, if you have one.
6. Run your syncs, and add the standby server again if you had one.

**Restoring screenshots** (superadmin-only) only adds what is missing and never replaces anything, so it''s safe on a server in use. Restore the backup first: a screenshot of a student this server doesn''t know is skipped.'),
  'DHCP leases, screenshots and chat files stay as they are',
  'DHCP leases, the pictures of screenshots and chat files stay as they are')
WHERE slug = 'backup-restore' AND strpos(content, '**Restoring screenshots**') = 0;
