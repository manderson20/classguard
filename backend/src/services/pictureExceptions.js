// Classes, groups and students who see pictures the image check would blur,
// on chosen sites or on every site (Policies & Safety > Unblurred Pictures).
// It only stops the blurring: a blocked site stays blocked for them.
const { pool, query, withTransaction } = require('../db');
const { normalizeSite } = require('./siteSuggest');
const { personIn, classIn } = require('./places');

const TARGETS = { class: 'class_id', group: 'group_id', student: 'student_id' };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

function siteOf(raw) {
  const { host, reason } = normalizeSite(raw);
  if (!host) throw fail(400, reason === 'Empty' ? 'Enter a site' : `That site can’t be used: ${reason}`);
  return host;
}

// true for every site, or the list of sites. Classes that have ended don't count.
async function unblurredFor(studentId) {
  const { rows } = await query(
    `SELECT DISTINCT e.host FROM picture_exceptions e
     WHERE e.student_id = $1
        OR e.group_id IN (SELECT group_id FROM group_members WHERE user_id = $1)
        OR e.class_id IN (SELECT c.id FROM class_members cm JOIN classes c ON c.id = cm.class_id
                          WHERE cm.student_id = $1 AND c.is_active)`, [studentId]);
  return rows.some(r => r.host === null) || rows.map(r => r.host);
}

async function list() {
  const { rows } = await query(
    `SELECT e.id, e.host, e.reason, e.created_at, b.full_name AS created_by_name,
            CASE WHEN e.class_id IS NOT NULL THEN 'class' WHEN e.group_id IS NOT NULL THEN 'group' ELSE 'student' END AS target,
            COALESCE(c.name, g.name, s.full_name, s.email) AS name,
            t.full_name AS teacher_name, c.is_active = false AS ended
     FROM picture_exceptions e
     LEFT JOIN classes c ON c.id = e.class_id
     LEFT JOIN users t   ON t.id = c.teacher_id
     LEFT JOIN groups g  ON g.id = e.group_id
     LEFT JOIN users s   ON s.id = e.student_id
     LEFT JOIN users b   ON b.id = e.created_by
     ORDER BY name, e.host NULLS FIRST`);
  return rows;
}

// What an exception can be given to, by name. within: only classes and students in
// these places (services/places.js).
async function findTargets({ target, search = '', within = null }) {
  if (!Object.hasOwn(TARGETS, target)) throw fail(400, 'Choose a class, a group or a student');
  const like = `%${String(search).trim().slice(0, 100).replace(/[\\%_]/g, '\\$&')}%`;
  const sql = {
    class: `SELECT c.id, c.name, t.full_name AS detail FROM classes c LEFT JOIN users t ON t.id = c.teacher_id
            WHERE c.is_active AND (c.name ILIKE $1 OR t.full_name ILIKE $1)`,
    group: `SELECT id, name, NULL AS detail FROM groups WHERE group_type <> 'filter' AND name ILIKE $1`,
    student: `SELECT id, COALESCE(full_name, email) AS name, email AS detail FROM users
              WHERE role = 'student' AND is_active AND (full_name ILIKE $1 OR email ILIKE $1)`,
  }[target];
  const values = [like];
  const reach = !within ? '' : ` AND ${target === 'class' ? classIn(within, 'c.id', values) : target === 'student' ? personIn(within, 'users.id', values) : 'false'}`;
  return (await query(`${sql}${reach} ORDER BY name LIMIT 20`, values)).rows;
}

// site: null for every site. Adding one that is already there changes nothing.
async function add({ target, targetId, site, reason, userId }, db = pool) {
  if (!Object.hasOwn(TARGETS, target) || !UUID.test(targetId)) throw fail(400, 'Choose a class, a group or a student');
  const host = site === null ? null : siteOf(site);
  const exists = {
    class: 'SELECT 1 FROM classes WHERE id = $1',
    group: `SELECT 1 FROM groups WHERE id = $1 AND group_type <> 'filter'`,
    student: `SELECT 1 FROM users WHERE id = $1 AND role = 'student'`,
  }[target];
  if (!(await db.query(exists, [targetId])).rowCount) throw fail(404, `That ${target} no longer exists`);
  await db.query(
    `INSERT INTO picture_exceptions (${TARGETS[target]}, host, reason, created_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT DO NOTHING`, [targetId, host, String(reason || '').trim().slice(0, 500) || null, userId]);
  return { host };
}

async function remove(id) {
  if (!UUID.test(id) || !(await query('DELETE FROM picture_exceptions WHERE id = $1', [id])).rowCount) {
    throw fail(404, 'That one is already gone');
  }
  return { ok: true };
}

// Approves a request for blurred pictures. The person approving chooses who
// gets it, and whether it is for the requested site or every site.
async function approve(requestId, { target, targetId, everywhere = false, message = null, userId }) {
  return withTransaction(async (client) => {
    const { rows: [request] } = await client.query(
      `UPDATE unblock_requests SET status = 'approved', reviewed_by = $2, reviewed_at = NOW(), answer_message = $3
       WHERE id = $1 AND kind = 'pictures' AND status = 'pending' RETURNING *`, [requestId, userId, message]);
    if (!request) throw fail(409, 'Someone already answered this request');
    await add({ target, targetId, site: everywhere === true ? null : request.domain, reason: request.reason, userId }, client);
    return request;
  });
}

// What a teacher sees on their class page.
async function forClass(classId) {
  const [{ rows: allowed }, { rows: requests }] = await Promise.all([
    query('SELECT host FROM picture_exceptions WHERE class_id = $1 ORDER BY host NULLS FIRST', [classId]),
    query(`SELECT id, domain, status, requested_at FROM unblock_requests
           WHERE class_id = $1 AND kind = 'pictures' AND status <> 'approved' ORDER BY requested_at DESC LIMIT 10`, [classId]),
  ]);
  return { sites: allowed.map(r => r.host), requests };
}

module.exports = { siteOf, unblurredFor, list, findTargets, add, remove, approve, forClass };
