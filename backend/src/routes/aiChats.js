// Reading and reviewing AI chats, and the settings for recording them.
// Recording itself is POST /extension/ai-chat.
const express = require('express');
const { query } = require('../db');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { can } = require('../services/permissions');
const { limitsOf, personIn, reaches } = require('../services/places');
const { logDeviceView } = require('../services/deviceViewAudit');
const aiChats = require('../services/aiChats');
const { CATEGORY_LABELS } = require('../services/aiChatRules');

const router = express.Router();

// Student and staff chats are separate permissions. Every handler below works
// out which of the two groups the person may see, and treats the rest, and
// their own chats, as if they didn't exist.
const readers = [authenticate, requirePermission('ai_chats', 'ai_chats_staff', { places: true })];
const settingsAuth = [authenticate, requirePermission('ai_chat_settings')];

const AREA = { student: 'ai_chats', staff: 'ai_chats_staff' };
// SQL for the chats they may see: whole groups, and of a role limited to some
// schools or OUs the people in those.
function mayRead(user, action, values) {
  return `(${Object.keys(AREA).map(a => {
    const p = `${AREA[a]}.${action}`;
    return `(c.audience = '${a}' AND ${can(user, p) ? 'true' : personIn(limitsOf(user, p), 'c.user_id', values)})`;
  }).join(' OR ')})`;
}

const STATUSES = ['new', 'follow_up', 'resolved', 'no_concern'];
const UUID = /^[0-9a-f-]{36}$/i;
const NOT_FOUND = { error: 'This chat was not found. It may have been deleted.' };

async function findChat(req, action) {
  if (!UUID.test(req.params.id)) return null;
  const values = [req.params.id, req.user.userId];
  const allowed = mayRead(req.user, action, values);
  const { rows: [chat] } = await query(
    `SELECT c.*, u.full_name, u.email, r.full_name AS reviewer_name
     FROM ai_conversations c JOIN users u ON u.id = c.user_id
     LEFT JOIN users r ON r.id = c.reviewed_by
     WHERE c.id = $1 AND ${allowed} AND c.user_id IS DISTINCT FROM $2`, values
  );
  return chat || null;
}

const log = (req, chat, action, detail = {}) =>
  logDeviceView({ viewerId: req.user.userId, studentId: chat.user_id, action, detail: { service: chat.service, chat_id: chat.id, ...detail } });

const describe = (c) => ({
  id: c.id, audience: c.audience, person: c.full_name || c.email, email: c.email,
  service: aiChats.SERVICES[c.service]?.label || c.service,
  level: c.level, category: CATEGORY_LABELS[c.category] || null, status: c.status,
  started_at: c.started_at, last_at: c.last_at,
});

// GET /ai-chats  — who, where, when and why it was flagged, but no chat text.
// Text is only shown by GET /:id, which is logged.
router.get('/', ...readers, async (req, res) => {
  const { audience, status, service, person } = req.query;
  const limit  = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

  const values = [req.user.userId];
  const where  = ['c.user_id IS DISTINCT FROM $1', mayRead(req.user, 'view', values)];
  const add = (sql, value) => { values.push(value); where.push(sql.replaceAll('?', `$${values.length}`)); };

  if (audience) add('c.audience = ?', String(audience));
  if (status === 'flagged') where.push('c.level IS NOT NULL');
  else if (STATUSES.includes(status)) add('c.status = ?', status);
  if (service) add('c.service = ?', String(service));
  if (person) add(`strpos(lower(coalesce(u.full_name, '') || ' ' || u.email), lower(?)) > 0`, String(person).trim());

  const from = `FROM ai_conversations c JOIN users u ON u.id = c.user_id WHERE ${where.join(' AND ')}`;
  const [{ rows }, { rows: [{ total }] }] = await Promise.all([
    query(
      `SELECT c.*, u.full_name, u.email,
              (SELECT COUNT(*)::int FROM ai_chat_turns t WHERE t.conversation_id = c.id) AS turns
       ${from}
       ORDER BY (c.status = 'new' AND c.level = 'urgent') DESC NULLS LAST, c.last_at DESC
       LIMIT ${limit} OFFSET ${offset}`, values
    ),
    query(`SELECT COUNT(*)::int AS total ${from}`, values),
  ]);
  res.json({ total, chats: rows.map(c => ({ ...describe(c), turns: c.turns })) });
});

// GET /ai-chats/waiting-count  — the number beside the menu item
router.get('/waiting-count', ...readers, async (req, res) => {
  const values = [req.user.userId];
  const allowed = mayRead(req.user, 'view', values);
  const { rows: [{ count }] } = await query(
    `SELECT COUNT(*)::int AS count FROM ai_conversations c WHERE c.status = 'new' AND ${allowed} AND c.user_id IS DISTINCT FROM $1`, values);
  res.json({ count });
});

// GET /ai-chats/services  — which sites can be read, and whether any stopped
router.get('/services', authenticate, requirePermission('ai_chats', 'ai_chats_staff', 'ai_chat_settings', { places: true }), async (req, res) => {
  const { record_students, record_staff } = await aiChats.getSettings();
  res.json({ record_students, record_staff, services: await aiChats.serviceHealth() });
});

router.get('/settings', ...settingsAuth, async (req, res) => {
  const { rows: changes } = await query(
    `SELECT a.created_at, a.details, u.full_name, u.email FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
     WHERE a.action = 'ai_chat_settings' ORDER BY a.created_at DESC LIMIT 10`
  );
  res.json({
    ...(await aiChats.getSettings()),
    history: changes.map(c => ({ at: c.created_at, by: c.full_name || c.email || 'Unknown', changes: c.details })),
  });
});

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

// PUT /ai-chats/settings  — only the settings sent are changed. Turning
// recording on needs notice_confirmed, and who said so is kept.
router.put('/settings', ...settingsAuth, async (req, res) => {
  const current = await aiChats.getSettings();
  const changes = {};

  for (const name of ['record_students', 'record_staff']) {
    const value = req.body[name];
    if (value === undefined || value === current[name]) continue;
    if (typeof value !== 'boolean') return res.status(400).json({ error: `${name} must be true or false` });
    if (value && req.body.notice_confirmed !== true) {
      return res.status(400).json({ error: 'Confirm that people have been told before turning recording on' });
    }
    changes[name] = value;
  }
  for (const name of ['keep_days', 'keep_flagged_days']) {
    const value = req.body[name];
    if (value === undefined || value === current[name]) continue;
    if (!Number.isInteger(value) || value < 1 || value > 3650) {
      return res.status(400).json({ error: 'Days must be a whole number from 1 to 3650' });
    }
    changes[name] = value;
  }
  for (const name of ['alert_emails_students', 'alert_emails_staff']) {
    if (req.body[name] === undefined) continue;
    const list = String(req.body[name]).split(',').map(s => s.trim()).filter(Boolean);
    const bad = list.find(e => !EMAIL.test(e));
    if (bad) return res.status(400).json({ error: `"${bad}" isn't an email address` });
    if (list.join(', ') !== current[name]) changes[name] = list.join(', ');
  }

  if (Object.keys(changes).length) {
    await aiChats.saveSettings(changes);
    await query(
      `INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, 'ai_chat_settings', 'settings', $2)`,
      [req.user.userId, JSON.stringify({
        ...changes, ...(changes.record_students || changes.record_staff ? { notice_confirmed: true } : {}),
      })]
    );
  }
  res.json(await aiChats.getSettings());
});

// GET /ai-chats/:id  — the whole chat. Logged before anything is returned, so
// there's no reading without a record of it.
router.get('/:id', ...readers, async (req, res) => {
  const chat = await findChat(req, 'view');
  if (!chat) return res.status(404).json(NOT_FOUND);
  await log(req, chat, 'ai_chat_viewed');

  const { rows: turns } = await query(
    'SELECT * FROM ai_chat_turns WHERE conversation_id = $1 ORDER BY created_at, id', [chat.id]
  );
  res.json({
    ...describe(chat),
    note: aiChats.open(chat.review_note), reviewed_at: chat.reviewed_at, reviewer: chat.reviewer_name,
    can_review: await reaches(req.user, chat.user_id, `${AREA[chat.audience]}.edit`),
    can_delete: await reaches(req.user, chat.user_id, `${AREA[chat.audience]}.delete`),
    turns: turns.map(t => ({
      id: t.id, at: t.created_at, level: t.level, reply_state: t.reply_state,
      prompt: aiChats.open(t.prompt), reply: aiChats.open(t.reply),
      reasons: JSON.parse(aiChats.open(t.reasons) || '[]').map(r => ({ ...r, category: CATEGORY_LABELS[r.category] })),
    })),
  });
});

// PATCH /ai-chats/:id  — a reviewer's decision. Body: { status, note }
router.patch('/:id', ...readers, async (req, res) => {
  const { status, note = '' } = req.body;
  if (!STATUSES.includes(status)) return res.status(400).json({ error: `status must be one of ${STATUSES.join(', ')}` });
  const chat = await findChat(req, 'edit');
  if (!chat) return res.status(404).json(NOT_FOUND);
  await query(
    `UPDATE ai_conversations SET status = $2, review_note = $3, reviewed_by = $4, reviewed_at = NOW() WHERE id = $1`,
    [chat.id, status, aiChats.seal(String(note).slice(0, 5000)), req.user.userId]
  );
  await log(req, chat, 'ai_chat_reviewed', { status });
  res.json({ ok: true });
});

// DELETE /ai-chats/:id
router.delete('/:id', ...readers, async (req, res) => {
  const chat = await findChat(req, 'delete');
  if (!chat) return res.status(404).json(NOT_FOUND);
  await log(req, chat, 'ai_chat_deleted');
  await query('DELETE FROM ai_conversations WHERE id = $1', [chat.id]);
  res.json({ ok: true });
});

module.exports = router;
