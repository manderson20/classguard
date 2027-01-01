// Putting a student in the Penalty Box, either directly or by answering a
// teacher's request. One request can wait per student, whoever asked.
const { query, withTransaction } = require('../db');
const { invalidatePolicy } = require('./policyResolver');
const { NEVER_LOCKED_ERROR, includesNeverLocked } = require('./neverLocked');
const { requestEmails } = require('./requestEmails');
const { siteAddress } = require('./siteAddress');
const recipients = require('./safetyRecipients');
const schoolTime = require('./schoolTime');
const events = require('../events');
const { personIn, andReach } = require('./places');

const KEEP_DAYS = 7; // how long a teacher sees an answer
const MOST = 100;    // students in one request
const IN_EMAIL = 30;

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const isIn = `pb.released_at IS NULL AND (pb.expires_at IS NULL OR pb.expires_at > NOW())`;

const DETAILS = `
  SELECT r.*, COALESCE(s.full_name, s.email) AS student_name, COALESCE(t.full_name, t.email) AS requested_by_name, c.name AS class_name
  FROM penalty_box_requests r JOIN users s ON s.id = r.student_id
  LEFT JOIN users t ON t.id = r.requested_by LEFT JOIN classes c ON c.id = r.class_id`;

async function filteringChanged(studentId) {
  await invalidatePolicy(studentId);
  events.emit('policy:updated', { studentId });
}

const answered = r => events.emit('penalty:answered', {
  userId: r.requested_by, id: r.id, name: r.student_name, status: r.status, message: r.answer_message,
});

// Puts a student in, or changes the entry they have. Requests that were waiting
// for this student are approved with it.
async function place({ studentId, userId, reason = null, expiresAt = null }) {
  const { entry, done } = await withTransaction(async (client) => {
    const { rows: [pb] } = await client.query(
      `INSERT INTO penalty_box (student_id, placed_by, reason, expires_at)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (student_id) WHERE released_at IS NULL
       DO UPDATE SET placed_by = EXCLUDED.placed_by, reason = EXCLUDED.reason, expires_at = EXCLUDED.expires_at, placed_at = NOW()
       RETURNING *`, [studentId, userId, reason, expiresAt]);
    const { rows } = await client.query(
      `UPDATE penalty_box_requests SET status = 'approved', reviewed_by = $2, reviewed_at = NOW(), penalty_box_id = $3
       WHERE student_id = $1 AND status = 'pending' RETURNING id`, [studentId, userId, pb.id]);
    return { entry: pb, done: rows };
  });
  await filteringChanged(studentId);
  for (const { id } of done) answered(await one(id));
  return entry;
}

const one = async (id) => (await query(`${DETAILS} WHERE r.id = $1`, [id])).rows[0];

// Students already in the Penalty Box or already asked for are left out.
async function ask({ studentIds, userId, classId = null, reason }) {
  const ids = [...new Set(studentIds)];
  if (ids.length > MOST) fail(400, `Choose at most ${MOST} students`);
  if (await includesNeverLocked(ids)) fail(400, NEVER_LOCKED_ERROR);
  const { rows } = await query(
    `INSERT INTO penalty_box_requests (student_id, requested_by, class_id, reason)
     SELECT u.id, $2, (SELECT class_id FROM class_members WHERE class_id = $3 AND student_id = u.id), $4 FROM users u
     WHERE u.id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM penalty_box pb WHERE pb.student_id = u.id AND ${isIn})
     ON CONFLICT (student_id) WHERE status = 'pending' DO NOTHING
     RETURNING id`, [ids, userId, classId, reason]);
  if (!rows.length) fail(409, ids.length === 1 ? 'This student is already in the Penalty Box or waiting for an answer' : 'These students are already in the Penalty Box or waiting for an answer');
  for (const { id } of rows) {
    const r = await one(id);
    if (r) events.emit('penalty:requested', { id, studentId: r.student_id, name: r.student_name, teacher: r.requested_by_name || 'A teacher' });
  }
  return { requested: rows.length, left_out: ids.length - rows.length };
}

const studentOf = async id => (await one(id))?.student_id;

// Everyone's waiting requests, or those of students in the places the person
// covers, plus the person's own with recent answers.
async function list({ userId, all, places = null }) {
  const values = [userId, all, KEEP_DAYS];
  const covered = personIn(places, 'r.student_id', values);
  const { rows } = await query(
    `${DETAILS}
     WHERE (($2 OR ${covered}) AND r.status = 'pending')
        OR (r.requested_by = $1 AND (r.status = 'pending' OR r.reviewed_at > NOW() - make_interval(days => $3)))
     ORDER BY r.status <> 'pending', r.requested_at DESC LIMIT 300`, values);
  return rows;
}

async function waiting(user) {
  const values = [];
  const reach = andReach(user, 'penalty_box_requests.view', 'r.student_id', values);
  const { rows: [{ count }] } = await query(`SELECT COUNT(*)::int AS count FROM penalty_box_requests r WHERE r.status = 'pending'${reach}`, values);
  return count;
}

async function answer({ id, status, message = null, userId }) {
  if (!['approved', 'declined'].includes(status)) fail(400, 'status must be approved or declined');
  const text = String(message || '').trim().slice(0, 500) || null;
  const found = await one(id);
  if (!found) fail(404, 'Request not found');
  if (status === 'approved' && await includesNeverLocked([found.student_id])) fail(400, NEVER_LOCKED_ERROR);

  await withTransaction(async (client) => {
    const { rows: [r] } = await client.query(
      `UPDATE penalty_box_requests SET status = $2, reviewed_by = $3, reviewed_at = NOW(), answer_message = $4
       WHERE id = $1 AND status = 'pending' RETURNING *`, [id, status, userId, text]);
    if (!r) fail(409, 'Someone already answered this request');
    if (status !== 'approved') return;
    // An entry whose time is up, but that the scheduler hasn't closed yet.
    await client.query('UPDATE penalty_box SET released_at = NOW() WHERE student_id = $1 AND released_at IS NULL AND expires_at <= NOW()', [r.student_id]);
    await client.query(
      `INSERT INTO penalty_box (student_id, placed_by, reason) VALUES ($1, $2, $3)
       ON CONFLICT (student_id) WHERE released_at IS NULL DO NOTHING`, [r.student_id, userId, r.reason]);
    await client.query(
      `UPDATE penalty_box_requests SET penalty_box_id = (SELECT id FROM penalty_box WHERE student_id = $2 AND released_at IS NULL) WHERE id = $1`,
      [id, r.student_id]);
  });
  if (status === 'approved') await filteringChanged(found.student_id);
  const now = await one(id);
  answered(now);
  return now;
}

async function cancel({ id, userId }) {
  const { rows } = await query(
    `DELETE FROM penalty_box_requests WHERE id = $1 AND requested_by = $2 AND status = 'pending' RETURNING id`, [id, userId]);
  if (!rows[0]) fail(404, 'No waiting request of yours found');
  events.emit('penalty:answered', { id });
}

// The people chosen for the student's building get the email (services/safetyRecipients.js).
// The addresses chosen on the Penalty Box page get the others.
// Neither the student nor the reason is in it: the reader signs in for that.
const emails = requestEmails({
  name: 'penalty-requests', emailsKey: 'penalty_request_emails', errorKey: 'penalty_request_email_error',
  waitKey: 'classguard:penalty-requests:wait', table: 'penalty_box_requests',
  peopleFor: async r => (await recipients.schoolPeople('penalty_box', r.student_id)).emails,
  waiting: async () => (await query(
    `${DETAILS} WHERE r.status = 'pending' AND r.emailed_at IS NULL AND r.requested_at > NOW() - INTERVAL '1 day' ORDER BY r.requested_at`)).rows,
  async compose(rows) {
    const one = rows.length === 1;
    return {
      subject: one ? '[ClassGuard] Penalty Box request' : `[ClassGuard] ${rows.length} Penalty Box requests`,
      text: [
        one ? 'A teacher asked to put a student in the Penalty Box.' : `Teachers asked to put ${rows.length} students in the Penalty Box.`, '',
        ...rows.slice(0, IN_EMAIL).map(r => `- ${r.requested_by_name || 'A teacher'}${r.class_name ? `, ${r.class_name}` : ''}, ${schoolTime.formatDateTime(r.requested_at)}`),
        ...(rows.length > IN_EMAIL ? [`And ${rows.length - IN_EMAIL} more.`] : []),
        '', 'Sign in to see who it is about and why, and to approve or decline:', `${await siteAddress()}/penalty-box`,
      ].join('\n'),
    };
  },
});

const notices = async settings => ({ ...settings, ...await recipients.coverage('penalty_box') });
const getNotices = async () => notices(await emails.getSettings());
const setEmails = async list => notices(await emails.setEmails(list));

module.exports = { place, ask, studentOf, list, waiting, answer, cancel, emailNew: emails.emailNew, getNotices, setEmails };
