// What My Classes and the class page show and change. Lessons themselves are in
// routes/classes.js. "Their own class" means its teacher or a co-teacher
// (class_staff).
const { query, withTransaction } = require('../db');
const { bells } = require('./classSchedule');
const { fail } = require('./teacherFilters');
const { resolvePolicy, resolveNetworkPolicy, blockedBySchool } = require('./policyResolver');
const { normalizeSite, under } = require('./siteSuggest');
const { getCategoryForDomain } = require('./categoryLookup');
const dryRun = require('./dryRun');
const { classSql, waysIn } = require('./classReach');

const isUnder = (host, list) => list.some(d => under(host, d));
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_MINUTES = 720;

// --- The list ---------------------------------------------------------------------
// Their own classes, and those their roles reach (services/classReach.js).
const OWN = id => `${id} IN (SELECT class_id FROM class_staff WHERE user_id = $1)`;
async function list({ user, ways, archived }) {
  const values = [user.userId, !!archived];
  const may = classSql(waysIn(user, 'any_class.edit', ['my_classes.edit']), 'c.id', values);
  const seen = classSql(ways, 'c.id', values);
  const { rows } = await query(
    `SELECT c.*, t.full_name AS teacher_name, into_c.name AS merged_into_name,
            EXISTS (SELECT 1 FROM class_staff cs WHERE cs.class_id = c.id AND cs.user_id = $1) AS mine,
            (${OWN('c.id')} OR ${may}) AS may_teach,
            (SELECT COUNT(*)::int FROM class_members cm WHERE cm.class_id = c.id) AS student_count,
            (SELECT json_agg(u.full_name ORDER BY u.full_name) FROM class_teachers ct JOIN users u ON u.id = ct.user_id
              WHERE ct.class_id = c.id) AS co_teachers,
            (SELECT to_jsonb(ls) FROM lesson_sessions ls WHERE ls.class_id = c.id AND ls.is_active LIMIT 1) AS active_lesson,
            (SELECT MAX(started_at) FROM lesson_sessions ls WHERE ls.class_id = c.id) AS last_started_at
     FROM classes c
     LEFT JOIN users t ON t.id = c.teacher_id
     LEFT JOIN classes into_c ON into_c.id = c.merged_into
     WHERE (${OWN('c.id')} OR ${seen})
       AND ($2 OR c.archived_at IS NULL)
     ORDER BY LOWER(c.name), c.period NULLS FIRST, c.id`,
    values
  );
  const ids = rows.map(c => c.id);
  const [times, devices] = await Promise.all([bells(ids), deviceCounts(ids)]);
  return rows.map(c => ({ ...c, ...times.get(c.id), devices: devices.get(c.id) || {} }));
}

// What each student last used in the past month: 'chromebook', 'mac' and so on.
const LAST_DEVICE = `LEFT JOIN LATERAL (
  SELECT device_type FROM screen_time_intervals s
  WHERE s.student_id = cm.student_id AND s.started_at > NOW() - INTERVAL '30 days' AND s.device_type <> 'other'
  ORDER BY s.started_at DESC LIMIT 1) d ON true`;

async function deviceCounts(classIds) {
  const { rows } = classIds.length ? await query(
    `SELECT cm.class_id, d.device_type, COUNT(*)::int AS n FROM class_members cm ${LAST_DEVICE}
     WHERE cm.class_id = ANY($1::uuid[]) AND d.device_type IS NOT NULL GROUP BY 1, 2`, [classIds]) : { rows: [] };
  const counts = new Map();
  for (const r of rows) counts.set(r.class_id, { ...counts.get(r.class_id), [r.device_type]: r.n });
  return counts;
}

// --- When a class ends ------------------------------------------------------------
// 'bell', 'open' (the teacher ends it) or a number of minutes. Returns a Date or null.
async function endsAt(classId, ends) {
  if (ends === undefined || ends === null || ends === 'open') return null;
  if (ends === 'bell') {
    const { bell_at } = (await bells([classId])).get(classId);
    if (!bell_at) throw fail(400, 'No period is going on for this class now, so choose another time for it to end');
    return bell_at;
  }
  const minutes = Number(ends);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_MINUTES) throw fail(400, `ends must be 'bell', 'open' or 1 to ${MAX_MINUTES} minutes`);
  return new Date(Date.now() + minutes * 60_000);
}

// --- People -----------------------------------------------------------------------
async function findStudents({ userId, ways, search }) {
  const term = String(search || '').trim().replace(/[\\%_]/g, '\\$&');
  if (term.length < 2) return [];
  const values = [userId, `%${term}%`];
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.email,
            json_agg(json_build_object('id', c.id, 'name', c.name, 'period', c.period,
              'in_session', EXISTS (SELECT 1 FROM lesson_sessions ls WHERE ls.class_id = c.id AND ls.is_active))
              ORDER BY LOWER(c.name), c.period) AS classes
     FROM users u JOIN class_members cm ON cm.student_id = u.id JOIN classes c ON c.id = cm.class_id AND c.archived_at IS NULL
     WHERE (u.full_name ILIKE $2 OR u.email ILIKE $2) AND (${OWN('c.id')} OR ${classSql(ways, 'c.id', values)})
     GROUP BY u.id ORDER BY u.full_name LIMIT 10`, values);
  return rows;
}

async function teachers(classId) {
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.email, u.id = c.teacher_id AS main FROM class_staff cs
     JOIN users u ON u.id = cs.user_id JOIN classes c ON c.id = cs.class_id
     WHERE cs.class_id = $1 ORDER BY main DESC, u.full_name`, [classId]);
  return rows;
}

const CAN_TEACH = "u.role <> 'student' AND u.is_active IS NOT FALSE";

async function findTeachers(classId, search) {
  const term = String(search || '').trim().replace(/[\\%_]/g, '\\$&');
  if (term.length < 2) return [];
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.email FROM users u
     WHERE ${CAN_TEACH} AND (u.full_name ILIKE $2 OR u.email ILIKE $2)
       AND u.id NOT IN (SELECT user_id FROM class_staff WHERE class_id = $1)
     ORDER BY u.full_name LIMIT 10`, [classId, `%${term}%`]);
  return rows;
}

async function addTeacher(classId, userId, by) {
  if (!UUID.test(userId)) throw fail(400, 'Choose who teaches it with you');
  const { rows: [person] } = await query(`SELECT 1 FROM users u WHERE u.id = $1 AND ${CAN_TEACH}`, [userId]);
  if (!person) throw fail(400, 'Only staff can teach a class');
  await query(
    `INSERT INTO class_teachers (class_id, user_id, added_by)
     SELECT id, $2, $3 FROM classes WHERE id = $1 AND teacher_id IS DISTINCT FROM $2 ON CONFLICT DO NOTHING`, [classId, userId, by]);
  return teachers(classId);
}

async function removeTeacher(classId, userId) {
  await query('DELETE FROM class_teachers WHERE class_id = $1 AND user_id::text = $2', [classId, String(userId)]);
  return teachers(classId);
}

// --- Student groups ---------------------------------------------------------------
async function groups(classId) {
  const { rows } = await query(
    `SELECT g.id, g.name, COALESCE(array_agg(m.student_id) FILTER (WHERE m.student_id IS NOT NULL), '{}') AS student_ids
     FROM class_groups g LEFT JOIN class_group_members m ON m.group_id = g.id
     WHERE g.class_id = $1 GROUP BY g.id ORDER BY LOWER(g.name)`, [classId]);
  return rows;
}

async function saveGroup(classId, groupId, { name, student_ids: ids = [] } = {}) {
  const title = typeof name === 'string' ? name.trim().slice(0, 100) : '';
  if (!title) throw fail(400, 'Give the group a name');
  if (!Array.isArray(ids) || ids.some(id => !UUID.test(id))) throw fail(400, 'student_ids must be a list of students');
  await withTransaction(async (client) => {
    const { rows: [group] } = groupId
      ? await client.query('UPDATE class_groups SET name = $3 WHERE id::text = $1 AND class_id = $2 RETURNING id', [String(groupId), classId, title])
      : await client.query('INSERT INTO class_groups (class_id, name) VALUES ($1, $2) RETURNING id', [classId, title]);
    if (!group) throw fail(404, 'Group not found');
    await client.query('DELETE FROM class_group_members WHERE group_id = $1', [group.id]);
    await client.query(
      `INSERT INTO class_group_members (group_id, class_id, student_id)
       SELECT $1, class_id, student_id FROM class_members WHERE class_id = $2 AND student_id = ANY($3::uuid[])`, [group.id, classId, ids]);
  }).catch((err) => {
    throw err.code === '23505' ? fail(409, 'This class already has a group with that name') : err;
  });
  return groups(classId);
}

async function removeGroup(classId, groupId) {
  await query('DELETE FROM class_groups WHERE class_id = $1 AND id::text = $2', [classId, String(groupId)]);
  return groups(classId);
}

// --- Check a Website --------------------------------------------------------------
// Whether a site opens for each student of a class, and what stops it.
async function checkSite(classId, address) {
  const { host } = normalizeSite(address);
  if (!host) throw fail(400, 'Type a website, such as example.org');
  const [{ rows: students }, network] = await Promise.all([
    query(`SELECT u.id, u.full_name FROM class_members cm JOIN users u ON u.id = cm.student_id
           WHERE cm.class_id = $1 ORDER BY u.full_name`, [classId]),
    resolveNetworkPolicy(),
  ]);
  const blocks = async policy => (await blockedBySchool([host], policy)).length > 0;
  const [onNetwork, category] = await Promise.all([blocks(network), getCategoryForDomain(host)]);
  const bySchool = [], byClass = [], passive = [];
  for (const { id, full_name: name } of students) {
    const policy = await resolvePolicy(id);
    const only   = policy.mode === 'lesson'; // the class allows only its own list
    const listed = only && isUnder(host, policy.resolvedAllowDomains);
    const school = (onNetwork && !isUnder(host, (policy.siteAccess || []).map(s => s.host)))
      || (only ? isUnder(host, policy.lessonSchoolBlocked) || await blocks({ ...policy, mode: policy.schoolOpen ? 'open' : 'standard', resolvedAllowDomains: policy.schoolAllowDomains })
        : await blocks(policy));
    const klass = only ? !listed : !isUnder(host, policy.lessonAllowDomains || [])
      && (isUnder(host, policy.lessonDenyDomains || []) || (policy.lessonBlockedCategories || []).includes(category));
    if (school && !(await dryRun.isOn(id))) bySchool.push(name);
    else if (klass) byClass.push(name);
    else if (school) passive.push(name);
  }
  return { host, students: students.length, blocked_by_school: bySchool, blocked_by_class: byClass, passive };
}

module.exports = {
  UUID, LAST_DEVICE, list, endsAt, findStudents, teachers, findTeachers, addTeacher, removeTeacher,
  groups, saveGroup, removeGroup, checkSite,
};
