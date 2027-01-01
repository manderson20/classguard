// Tells staff that an unblock request came in, and tells whoever asked what the
// answer was. Everything that makes or answers a request calls asked() or
// answered(), whichever page it came from.
//
// Staff: a line at the top of ClassGuard for people who may answer, and an email
// to the addresses chosen on the Unblock Requests page.
// Who asked: a note in Chrome, from the next heartbeat (routes/extension.js).
// Staff, and people known only by the address they typed, get an email.
// review_note is for staff only. answer_message is what the person who asked sees.
const { query } = require('../db');
const redis = require('../redis');
const events = require('../events');
const emailList = require('./emailList');
const schoolTime = require('./schoolTime');
const mailer = require('./mailer');

const EMAILS_KEY = 'unblock_request_emails';
const ERROR_KEY  = 'unblock_request_email_error';
const WAIT_KEY   = 'classguard:unblock-notices:wait';
// After an email, requests are collected this long for the next one, so a whole
// class asking at once is two emails and not thirty.
const WAIT_S     = 10 * 60;
const IN_EMAIL   = 30;
const KEEP_DAYS  = 7;

const DETAILS = `
  SELECT r.*, COALESCE(u.full_name, u.email) AS student_name, u.role AS student_role, u.email AS student_email, c.name AS class_name,
         COALESCE(f.full_name, f.email) AS for_student_name
  FROM unblock_requests r LEFT JOIN users u ON u.id = r.student_id LEFT JOIN classes c ON c.id = r.class_id
  LEFT JOIN users f ON f.id = r.for_student_id`;

const quiet = (what, promise) => promise.catch(err => console.error(`[unblock-notices] ${what}: ${err.message}`));
const cleanMessage = text => String(text || '').trim().slice(0, 500) || null;
const nameOf = r => r.student_name || r.requester_name || r.requester_email || 'Someone';

// --- To staff ---------------------------------------------------------------------
async function tellStaff(id) {
  const { rows: [r] } = await query(`${DETAILS} WHERE r.id = $1`, [id]);
  if (r) events.emit('unblock:requested', { id, domain: r.domain, kind: r.kind, name: nameOf(r), className: r.class_name });
}
const asked = id => quiet('staff not told', tellStaff(id));

function line(r) {
  const who = r.penalty_box_id ? `${r.requester_name || 'A teacher'}, for ${r.student_name}`
    : `${nameOf(r)}${r.student_id ? '' : ' (typed name, not signed in)'}`;
  return [
    `${r.domain}${r.kind === 'pictures' ? ' (blurred pictures)' : ''}`,
    `  Asked by: ${who}${r.class_name ? `, for ${r.for_student_name ? `${r.for_student_name} in ` : ''}the class ${r.class_name}` : ''}`,
    `  When: ${schoolTime.formatDateTime(r.requested_at)}`,
    `  Reason: ${r.reason ? String(r.reason).slice(0, 300) : 'none given'}`,
  ].join('\n');
}

// Every minute. Requests that were answered before their email went out are left
// out, and so are old ones, such as after a backup was restored.
async function emailNew() {
  const to = await emailList.get(EMAILS_KEY);
  if (!to.length || await redis.exists(WAIT_KEY)) return { sent: false };
  const { rows } = await query(
    `${DETAILS} WHERE r.status = 'pending' AND r.emailed_at IS NULL AND r.requested_at > NOW() - INTERVAL '1 day' ORDER BY r.requested_at`);
  if (!rows.length) return { sent: false };
  await redis.set(WAIT_KEY, '1', 'EX', WAIT_S);

  const one = rows.length === 1;
  let error = null;
  try {
    const result = await mailer.sendMail({
      to: to.join(','),
      subject: one ? `[ClassGuard] Unblock request: ${rows[0].domain}` : `[ClassGuard] ${rows.length} unblock requests`,
      text: [
        one ? 'Someone asked for a website in ClassGuard.' : `${rows.length} requests for websites are waiting in ClassGuard.`, '',
        ...rows.slice(0, IN_EMAIL).flatMap(r => [line(r), '']),
        ...(rows.length > IN_EMAIL ? [`And ${rows.length - IN_EMAIL} more.`, ''] : []),
        'Answer under Unblock Requests in ClassGuard. Whoever asked is told what you decide.',
      ].join('\n'),
    });
    if (!result.sent) error = result.reason === 'SMTP not configured' ? 'Email isn\'t set up yet. Add a mail server under Settings.' : result.reason;
  } catch (err) { error = err.message || 'Unknown error'; }

  if (!error) await query('UPDATE unblock_requests SET emailed_at = NOW() WHERE id = ANY($1)', [rows.map(r => r.id)]);
  else console.error(`[unblock-notices] new requests not emailed: ${error}`);
  await saveError(error);
  return { sent: !error, error, requests: rows.length };
}

const saveError = error => query(
  `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [ERROR_KEY, error ? error.slice(0, 500) : '']);

async function getSettings() {
  const [emails, { rows }] = await Promise.all([emailList.get(EMAILS_KEY), query('SELECT value FROM settings WHERE key = $1', [ERROR_KEY])]);
  return { emails, error: (emails.length && rows[0]?.value) || null };
}

async function setEmails(emails) {
  const before = await emailList.get(EMAILS_KEY);
  await emailList.set(EMAILS_KEY, emails);
  // Turned on just now: only requests from here on, not the ones already on the page.
  if (!before.length) await query(`UPDATE unblock_requests SET emailed_at = NOW() WHERE emailed_at IS NULL`);
  await saveError(null);
  await redis.del(WAIT_KEY);
  return getSettings();
}

// --- To whoever asked ---------------------------------------------------------------
// What happened, in one sentence. Approving can open a site for others than the
// person who asked, so it's only called open when it is.
async function outcome(r) {
  const what = r.kind === 'pictures' ? `see the pictures on ${r.domain}` : `open ${r.domain}`;
  if (r.status !== 'approved') return { text: `Your request to ${what} wasn't approved.`, open: false };
  if (r.kind === 'site' && r.student_id && !r.penalty_box_id && !r.class_id) {
    const { resolvePolicy } = require('./policyResolver'); // it needs siteAccess.js, which the routes load first
    const host = require('./pictureExceptions').siteOf(r.domain);
    const open = (await resolvePolicy(r.student_id)).siteAccess?.find(s => s.host === host);
    if (open) return { text: `${r.domain} is open for you${open.until ? ` until ${schoolTime.formatDateTime(open.until)}` : ''}.`, open: true };
  }
  return { text: `Your request to ${what} was approved.`, open: false };
}

// The address to write to, or null. A typed address could be anybody's, so it
// only counts when it belongs to an account here.
async function addressOf(r) {
  if (r.student_id && !r.penalty_box_id) return r.student_role === 'student' ? null : r.student_email;
  const { rows: [known] } = await query('SELECT email FROM users WHERE LOWER(email) = LOWER($1) AND is_active LIMIT 1', [r.requester_email]);
  return known?.email || null;
}

async function tellAsker(id) {
  const { rows: [r] } = await query(`${DETAILS} WHERE r.id = $1`, [id]);
  if (!r) return;
  // A Penalty Box request is the teacher's, about the student in student_id.
  events.emit('unblock:answered', {
    userId: r.penalty_box_id ? null : r.student_id, id, classId: r.class_id, domain: r.domain, status: r.status,
    message: r.answer_message, // never review_note, which is for staff who answer
  });
  const to = await addressOf(r);
  if (!to) return;
  await mailer.sendMail({
    to, subject: `[ClassGuard] Your request for ${r.domain}`,
    text: [
      (await outcome(r)).text, ...(r.penalty_box_id ? [`This is for ${r.student_name}, who is in the Penalty Box.`] : []),
      ...(r.class_name ? [`You asked for ${r.for_student_name ? `${r.for_student_name} in ` : ''}the class ${r.class_name}.`] : []),
      ...(r.answer_message ? ['', r.answer_message] : []),
      '', 'If you didn\'t ask for this, you can ignore this email.',
    ].join('\n'),
  });
}
const answered = id => quiet('whoever asked not told', tellAsker(id));

// Answers Chrome hasn't shown yet.
async function answersFor(userId) {
  const { rows } = await query(
    `SELECT * FROM unblock_requests WHERE student_id = $1 AND status <> 'pending' AND answer_seen_at IS NULL
       AND penalty_box_id IS NULL AND reviewed_at > NOW() - make_interval(days => $2) ORDER BY reviewed_at LIMIT 5`, [userId, KEEP_DAYS]);
  return Promise.all(rows.map(async r => ({
    id: r.id, domain: r.domain, kind: r.kind, status: r.status, ...await outcome(r), message: r.answer_message,
  })));
}

const markSeen = (userId, ids) => query(
  `UPDATE unblock_requests SET answer_seen_at = NOW()
   WHERE student_id = $1 AND id::text = ANY($2::text[]) AND status <> 'pending' AND answer_seen_at IS NULL`,
  [userId, (Array.isArray(ids) ? ids : []).slice(0, 20).map(String)]);

module.exports = { asked, answered, answersFor, markSeen, emailNew, getSettings, setEmails, cleanMessage };
