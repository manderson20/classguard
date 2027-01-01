// How long screenshots and files sent in chats are kept: one setting for both,
// under Settings. An alert someone still has to deal with stays, however old.
const fs   = require('fs');
const path = require('path');
const { query } = require('../db');
const { CHOICES, keeper } = require('./usageRetention');

const CHAT_FILES_DIR = process.env.CHAT_FILES_DIR || path.join(__dirname, '../../chat-files');
const DELETED = 'A file was sent here. It was deleted because the school no longer keeps files this old.';

const { get, set, due } = keeper({ keepKey: 'evidence_keep_days', startKey: 'evidence_cleanup_from', action: 'evidence_retention' });

// On the primary, each night. The database writes down which pictures go, and
// every server then deletes its own copy (services/screenshotCopies.js).
async function prune(now = Date.now()) {
  const days = await due(now);
  if (!days) return null;
  const { rowCount: screenshots } = await query(
    `DELETE FROM screenshots
      WHERE created_at < NOW() - make_interval(days => $1)
        AND NOT (status = 'in_review'
             OR (status = 'new' AND (risk_score IS NOT NULL OR alerted_at IS NOT NULL OR assigned_to IS NOT NULL)))`, [days]);
  const { rowCount: files } = await query(
    `UPDATE chat_messages SET body = COALESCE(NULLIF(body, ''), $2), attachment_path = NULL, attachment_name = NULL,
            attachment_mime = NULL, attachment_size = NULL
      WHERE attachment_path IS NOT NULL AND created_at < NOW() - make_interval(days => $1)`, [days, DELETED]);
  if (screenshots || files) console.log(`[retention] deleted ${screenshots} screenshots and ${files} chat files older than ${days} days`);
  await removeChatFiles(now);
  return { screenshots, files };
}

// On every server, because a server that was the primary before has files too. A
// file goes only when it is too old and no message has it any more.
async function removeChatFiles(now = Date.now(), dir = CHAT_FILES_DIR) {
  const { keep_days: days, cleanup_from: from } = await get();
  if (!days || !CHOICES.includes(days) || !from || now < Date.parse(from)) return 0;
  let removed = 0;
  const entries = await fs.promises.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const full = path.join(entry.parentPath, entry.name);
    const stat = await fs.promises.stat(full).catch(() => null);
    if (!stat || now - stat.mtimeMs < days * 86_400_000) continue;
    const { rows } = await query('SELECT 1 FROM chat_messages WHERE attachment_path = $1 LIMIT 1', [path.relative(dir, full)]);
    if (rows.length) continue;
    await fs.promises.unlink(full);
    removed += 1;
  }
  return removed;
}

module.exports = { CHOICES, DELETED, get, set, prune, removeChatFiles };
