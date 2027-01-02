// The history of a safety alert: each email and whether the mail server took it,
// who opened it, started on it and decided, and what they wrote. Lines are only
// added; the database refuses to change one (migration 412).
const { query } = require('../db');

const OPENED_MINUTES = 10; // opening it again within this time isn't a new line

// Never in the way of the alert itself. db: a client, inside a transaction.
async function add(alertId, kind, detail = {}, actorId = null, db = { query }) {
  await db.query(
    `INSERT INTO safety_alert_events (screenshot_id, kind, detail, actor_id, actor_name)
     SELECT s.id, $2, $3, $4, (SELECT COALESCE(full_name, email) FROM users WHERE id = $4::uuid) FROM screenshots s WHERE s.id = $1`,
    [alertId, kind, JSON.stringify(detail), actorId]);
}
const note = (...args) => add(...args).catch(err => console.error('[alert-history]', err.message));

// stage: 'first', 'district', 'nobody' or 'review'. A mail server that stays away
// is tried every few minutes: the same failure is one line an hour.
async function email(alertId, stage, to, result) {
  const detail = { stage, to, accepted: result.sent === true, ...(result.rejected ? { rejected: result.rejected } : {}) };
  if (!detail.accepted) {
    detail.reason = String(result.reason || 'unknown').slice(0, 300);
    const { rowCount } = await query(
      `SELECT 1 FROM safety_alert_events WHERE screenshot_id = $1 AND kind = 'email' AND created_at > NOW() - INTERVAL '1 hour'
         AND detail->>'stage' = $2 AND detail->>'reason' = $3`, [alertId, stage, detail.reason]);
    if (rowCount) return;
  }
  await add(alertId, 'email', detail);
}
const noteEmail = (...args) => email(...args).catch(err => console.error('[alert-history]', err.message));

// Sends one email and keeps what came of it. A failure is an answer, not an error.
async function send(alertId, stage, to, mail) {
  let result = { sent: false, reason: 'no recipients' };
  if (to.length) try { result = await require('./mailer').sendMail({ to: to.join(','), ...mail }); } catch (err) { result = { sent: false, reason: err.message }; }
  await noteEmail(alertId, stage, to, result);
  return result;
}

async function opened(alertId, userId) {
  const { rowCount } = await query(
    `SELECT 1 FROM safety_alert_events WHERE screenshot_id = $1 AND kind = 'opened' AND actor_id = $2
       AND created_at > NOW() - INTERVAL '${OPENED_MINUTES} minutes'`, [alertId, userId]);
  if (!rowCount) await add(alertId, 'opened', {}, userId);
}

// was, now: the alert before and after someone changed it.
async function changed(was, now, userId) {
  const closed = (s) => ['resolved', 'dismissed'].includes(s.status);
  const started = (s) => s.status !== 'new' || !!s.assigned_to;
  const notes = (now.resolution_notes || '') !== (was.resolution_notes || '') ? { notes: now.resolution_notes || '' } : {};
  if (closed(now) && now.status !== was.status) return add(now.id, 'decided', { decision: now.status, ...notes }, userId);
  if (closed(was) && !closed(now)) return add(now.id, 'reopened', notes, userId);
  if (started(now) && !started(was)) return add(now.id, 'started', notes, userId);
  if (now.assigned_to && now.assigned_to !== was.assigned_to) await add(now.id, 'assigned', notes, userId);
  else if ('notes' in notes) await add(now.id, 'notes', notes, userId);
}

async function of(alert) {
  const { rows } = await query(
    `SELECT e.id, e.kind, e.created_at AS at, COALESCE(u.full_name, u.email, e.actor_name) AS who, e.detail
     FROM safety_alert_events e LEFT JOIN users u ON u.id = e.actor_id
     WHERE e.screenshot_id = $1 ORDER BY e.created_at, e.id LIMIT 500`, [alert.id]);
  return rows;
}

module.exports = { add, note, noteEmail, send, opened, changed, of };
