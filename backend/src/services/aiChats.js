// AI chats from the Chrome extension: storing them, deciding which need a
// person, telling reviewers, and deleting them on time. The rules themselves
// are in aiChatRules.js; the pages that read chats are in routes/aiChats.js.
const { query, withTransaction } = require('../db');
const config = require('../config');
const events = require('../events');
const { seal, open } = require('./secretBox');
const { checkTurn, higher, CATEGORY_LABELS } = require('./aiChatRules');

// Keep in step with chrome-extension/src/lib/aiChatSites.js, which knows how
// to read each site. replies: false means only what the person typed is read.
const SERVICES = {
  chatgpt:   { label: 'ChatGPT',           replies: true },
  gemini:    { label: 'Gemini',            replies: true },
  claude:    { label: 'Claude',            replies: true },
  google_ai: { label: 'Google AI Mode',    replies: false },
  copilot:   { label: 'Microsoft Copilot', replies: false },
  grok:      { label: 'Grok',              replies: false },
};

const MAX_TEXT = 20_000;
const RENOTIFY_MINUTES = 30;

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
const DEFAULTS = {
  ai_chat_record_students: 'false',
  ai_chat_record_staff:    'false',
  ai_chat_keep_days:         '30',   // nothing flagged, or marked no concern
  ai_chat_keep_flagged_days: '365',  // flagged, counted from the review
  ai_chat_alert_emails_students: '',
  ai_chat_alert_emails_staff:    '',
};
const SETTING_KEYS = Object.keys(DEFAULTS);

async function getSettings() {
  const { rows } = await query('SELECT key, value FROM settings WHERE key = ANY($1)', [SETTING_KEYS]);
  const s = { ...DEFAULTS, ...Object.fromEntries(rows.filter(r => r.value !== null).map(r => [r.key, r.value])) };
  return {
    record_students: s.ai_chat_record_students === 'true',
    record_staff:    s.ai_chat_record_staff === 'true',
    keep_days:         parseInt(s.ai_chat_keep_days, 10) || 30,
    keep_flagged_days: parseInt(s.ai_chat_keep_flagged_days, 10) || 365,
    alert_emails_students: s.ai_chat_alert_emails_students,
    alert_emails_staff:    s.ai_chat_alert_emails_staff,
  };
}

async function saveSettings(changes) {
  await withTransaction(async (client) => {
    for (const [name, value] of Object.entries(changes)) {
      await client.query(
        `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [`ai_chat_${name}`, String(value)]
      );
    }
  });
  switches = null;
}

const audienceOf = (role) => (role === 'student' ? 'student' : 'staff');

// Asked on every heartbeat from every device, so remembered for a few seconds.
let switches = null;
async function isRecording(role) {
  if (!switches || switches.until < Date.now()) {
    const { record_students, record_staff } = await getSettings();
    switches = { student: record_students, staff: record_staff, until: Date.now() + 15_000 };
  }
  return switches[audienceOf(role)];
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------
class BadTurn extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Postgres text can't hold a NUL character
const clean = (text) => (typeof text === 'string' ? text.replaceAll('\u0000', '').trim().slice(0, MAX_TEXT) : '');

function readTurn(body) {
  const { service, conversation_key, external_id, turn_id, reply_state } = body || {};
  if (!Object.hasOwn(SERVICES, service)) throw new BadTurn('Unknown service');
  if (!UUID.test(conversation_key) || !UUID.test(turn_id)) throw new BadTurn('conversation_key and turn_id must be UUIDs');
  const prompt = clean(body.prompt);
  if (!prompt) throw new BadTurn('prompt required');
  return {
    service, prompt,
    clientKey:  conversation_key.toLowerCase(),
    turnId:     turn_id.toLowerCase(),
    externalId: typeof external_id === 'string' && external_id ? external_id.replaceAll('\u0000', '').slice(0, 200) : null,
    reply:      clean(body.reply) || null,
    replyState: !SERVICES[service].replies ? 'unsupported'
      : ['done', 'missing'].includes(reply_state) ? reply_state : 'waiting',
  };
}

// The extension sends a turn when the person submits it, and again as the
// reply arrives, so this has to be safe to repeat.
async function recordTurn(userId, role, body) {
  const turn = readTurn(body);
  const { rows: keywords } = await query('SELECT keyword, category FROM content_keywords WHERE is_active = true');
  const found = checkTurn(turn, keywords);
  const audience = audienceOf(role);

  const result = await withTransaction(async (client) => {
    // One at a time per person: two tabs, or a prompt and its reply, can
    // arrive together.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`ai-chat:${userId}`]);

    // The site's own id wins: it's the same chat after a reload, when the
    // extension has made a new key.
    let { rows: [conv] } = await client.query(
      `SELECT * FROM ai_conversations
       WHERE user_id = $1 AND service = $2 AND (client_key = $3 OR external_id = $4)
       ORDER BY (external_id IS NOT DISTINCT FROM $4) DESC LIMIT 1`,
      [userId, turn.service, turn.clientKey, turn.externalId]
    );
    if (!conv) {
      ({ rows: [conv] } = await client.query(
        `INSERT INTO ai_conversations (user_id, audience, service, client_key, external_id)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [userId, audience, turn.service, turn.clientKey, turn.externalId]
      ));
    }

    const { rows: [before] } = await client.query(
      'SELECT level, reply, reply_state FROM ai_chat_turns WHERE conversation_id = $1 AND client_id = $2',
      [conv.id, turn.turnId]
    );
    // A late or repeated message never erases a reply, or a flag, already stored.
    const keepOld = before && !turn.reply && before.reply;
    const flag = before && higher(before.level, found.level) ? null : found;
    await client.query(
      `INSERT INTO ai_chat_turns (conversation_id, client_id, prompt, reply, reply_state, level, category, reasons)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (conversation_id, client_id) DO UPDATE SET
         reply       = EXCLUDED.reply,
         reply_state = EXCLUDED.reply_state,
         level       = CASE WHEN $9 THEN EXCLUDED.level    ELSE ai_chat_turns.level END,
         category    = CASE WHEN $9 THEN EXCLUDED.category ELSE ai_chat_turns.category END,
         reasons     = CASE WHEN $9 THEN EXCLUDED.reasons  ELSE ai_chat_turns.reasons END`,
      [conv.id, turn.turnId, seal(turn.prompt), keepOld ? before.reply : seal(turn.reply),
       keepOld ? before.reply_state : turn.replyState,
       found.level, found.category, found.level ? seal(JSON.stringify(found.reasons)) : null, !!flag]
    );

    const newlyFlagged = higher(found.level, before?.level);
    const raises = higher(found.level, conv.level);
    await client.query(
      `UPDATE ai_conversations SET
         last_at     = NOW(),
         external_id = COALESCE(external_id, $2),
         level       = CASE WHEN $3 THEN $4 ELSE level END,
         category    = CASE WHEN $3 THEN $5 ELSE category END,
         -- Something new to look at puts a reviewed chat back in the list,
         -- unless someone is still following it up.
         status      = CASE WHEN $6 AND status IS DISTINCT FROM 'follow_up' THEN 'new' ELSE status END
       WHERE id = $1`,
      [conv.id, turn.externalId, raises, found.level, found.category, newlyFlagged]
    );

    if (!(newlyFlagged && found.level === 'urgent')) return { conv };
    // Claimed in the database, so a burst of messages sends one email.
    const { rowCount } = await client.query(
      `UPDATE ai_conversations SET notified_at = NOW()
       WHERE id = $1 AND (notified_at IS NULL OR notified_at < NOW() - INTERVAL '${RENOTIFY_MINUTES} minutes')`,
      [conv.id]
    );
    return { conv, notify: rowCount > 0 };
  });

  if (result.notify) {
    notifyUrgent({ ...result.conv, category: found.category })
      .catch(err => console.error('[ai-chats] urgent email failed:', err.message));
  }
}

// ---------------------------------------------------------------------------
// Telling reviewers. Neither the email nor the banner has a name or any chat
// text: the reader signs in for that, and doing so is logged.
// ---------------------------------------------------------------------------
async function siteAddress() {
  const { rows } = await query('SELECT domain FROM tls_config WHERE enabled = true AND domain IS NOT NULL LIMIT 1');
  return (rows[0] ? `https://${rows[0].domain}` : config.appUrl).replace(/\/$/, '');
}

async function recipients(audience, exceptUserId) {
  const settings = await getSettings();
  const list = settings[audience === 'staff' ? 'alert_emails_staff' : 'alert_emails_students']
    .split(',').map(s => s.trim()).filter(Boolean);
  if (!exceptUserId || !list.length) return list;
  // Someone on the list doesn't get told about their own chat.
  const { rows: [person] } = await query('SELECT email FROM users WHERE id = $1', [exceptUserId]);
  return list.filter(e => e.toLowerCase() !== person?.email?.toLowerCase());
}

async function notifyUrgent({ id, user_id, audience, service, category }) {
  events.emit('ai-chats:urgent', { id, userId: user_id, audience, service: SERVICES[service].label, category: CATEGORY_LABELS[category] });
  const district = await recipients(audience, user_id);
  const who = audience === 'staff' ? 'staff member' : 'student';
  const mail = {
    subject: `[ClassGuard] Urgent: a ${who}'s AI chat needs review`,
    text:
      `ClassGuard flagged a ${who}'s chat on ${SERVICES[service].label} as urgent.\n\n` +
      `Reason: ${CATEGORY_LABELS[category]}\n\n` +
      `Sign in to read it and see who it is:\n${await siteAddress()}/admin/ai-chats/${id}\n\n` +
      'The flag comes from fixed words and phrases, so it can be wrong. Read the whole chat before acting on it.',
  };
  // A student's own school hears first. Staff chats only go to their own list.
  if (audience === 'student') {
    await require('./safetyRecipients').deliver({ kind: 'ai_chats', studentId: user_id, refId: id, district, mail });
  } else if (district.length) {
    await require('./mailer').sendMail({ to: district.join(','), ...mail });
  }
}

// Each morning: a reminder of what's still waiting, only when something is.
async function sendDailyReminder() {
  for (const audience of ['student', 'staff']) {
    const { rows: [n] } = await query(
      `SELECT COUNT(*) FILTER (WHERE level = 'urgent')::int AS urgent, COUNT(*)::int AS total
       FROM ai_conversations WHERE status = 'new' AND audience = $1`, [audience]
    );
    const to = n.total ? await recipients(audience) : [];
    if (!to.length) continue;
    const who = audience === 'staff' ? 'staff' : 'student';
    await require('./mailer').sendMail({
      to: to.join(','),
      subject: `[ClassGuard] ${n.total} ${who} AI chat${n.total === 1 ? '' : 's'} waiting for review`,
      text: `${n.total} flagged ${who} AI chat${n.total === 1 ? ' is' : 's are'} waiting for review` +
        `${n.urgent ? `, ${n.urgent} of them urgent` : ''}.\n\n${await siteAddress()}/admin/ai-chats`,
    });
  }
}

// ---------------------------------------------------------------------------
// Deleting on time. A chat that hasn't been reviewed yet, or is being followed
// up, stays until someone finishes with it.
// ---------------------------------------------------------------------------
async function purgeOld() {
  const { keep_days, keep_flagged_days } = await getSettings();
  const { rowCount } = await query(
    `DELETE FROM ai_conversations
     WHERE ((status IS NULL OR status = 'no_concern') AND last_at < NOW() - make_interval(days => $1))
        OR (status = 'resolved' AND GREATEST(last_at, reviewed_at) < NOW() - make_interval(days => $2))`,
    [keep_days, keep_flagged_days]
  );
  if (rowCount) console.log(`[ai-chats] deleted ${rowCount} chats past their keep-until date`);
  return rowCount;
}

// ---------------------------------------------------------------------------
// Is each service still being read? When a site changes its design, prompts
// keep arriving and replies stop.
// ---------------------------------------------------------------------------
async function serviceHealth() {
  const { rows } = await query(
    `SELECT c.service, COUNT(*)::int AS chats, MAX(t.created_at) AS last_at,
            COUNT(*) FILTER (WHERE t.reply_state = 'missing')::int AS missing
     FROM ai_chat_turns t JOIN ai_conversations c ON c.id = t.conversation_id
     WHERE t.created_at > NOW() - INTERVAL '7 days' GROUP BY c.service`
  );
  const byService = Object.fromEntries(rows.map(r => [r.service, r]));
  return Object.entries(SERVICES).map(([key, { label, replies }]) => {
    const { chats = 0, missing = 0, last_at = null } = byService[key] || {};
    return { key, label, replies, prompts: chats, missing, last_at, problem: missing >= 3 && missing / chats > 0.5 };
  });
}

module.exports = {
  SERVICES, BadTurn, getSettings, saveSettings, isRecording, recordTurn,
  sendDailyReminder, purgeOld, serviceHealth, seal, open,
};
