// Which people a limited role reaches.
//
// A super admin can give someone a role for only some schools or Google OUs
// (role_limits and role_places, migration 350). What such a role gives is kept
// apart from the person's other permissions, in user.limits, and can() doesn't
// know about it. So a route that wasn't written for limited roles refuses them,
// and can't show other buildings by mistake.
//
// TO LET A LIMITED ROLE USE A ROUTE: add the action to the area's `places` in
// permissionCatalog.js, guard the route with requirePermission(..., { places: true }),
// and check or filter every person in it with the functions here. Then add it to
// test/places.test.js, which fails until you do.
const { query } = require('../db');
const { ouWithin } = require('./ouMatch');
const { normalizePrefix } = require('./schools');

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// Where these permissions reach through limited roles: { schools, ous }, or null.
function limitsOf(user, ...permissions) {
  const found = permissions.map(p => user?.limits?.[p]).filter(Boolean);
  if (!found.length) return null;
  return { schools: [...new Set(found.flatMap(l => l.schools))], ous: [...new Set(found.flatMap(l => l.ous))] };
}

// SQL: is this person in one of the places? `id` is a SQL expression. What it
// needs is added to `values`. Without places, nobody is.
function personIn(places, id, values) {
  if (!places) return 'false';
  values.push(places.ous, places.schools);
  const [ous, schools] = [`$${values.length - 1}::text[]`, `$${values.length}::uuid[]`];
  return `EXISTS (SELECT 1 FROM users pu WHERE pu.id = ${id} AND (
    EXISTS (SELECT 1 FROM unnest(${ous}) AS pl(ou) WHERE ${ouWithin('pu.google_ou', 'pl.ou')})
    OR EXISTS (SELECT 1 FROM user_schools ps JOIN schools s ON s.id = ps.school_id AND s.is_active
               WHERE ps.user_id = pu.id AND ps.school_id = ANY(${schools}))))`;
}

// SQL: everyone in the places, for "user_id IN ...". Much faster than personIn() when
// it filters a table with a row for every visit or lookup.
const peopleIn = (places, values) => `(SELECT pi.id FROM users pi WHERE ${personIn(places, 'pi.id', values)})`;

// SQL: a class is in the places when it is a class of a chosen school, or when all
// of its students are in them. Otherwise, changing something for the class would
// reach students of another building.
function classIn(places, id, values) {
  if (!places) return 'false';
  const everyone = personIn(places, 'pm.student_id', values);
  values.push(places.schools);
  return `(EXISTS (SELECT 1 FROM classes pc JOIN schools s ON s.id = pc.school_id AND s.is_active
                   WHERE pc.id = ${id} AND pc.school_id = ANY($${values.length}::uuid[]))
    OR (EXISTS (SELECT 1 FROM class_members pm WHERE pm.class_id = ${id})
        AND NOT EXISTS (SELECT 1 FROM class_members pm WHERE pm.class_id = ${id} AND NOT ${everyone})))`;
}

// Who an unblock request is about: the student it's for, the class it's for, or
// whoever asked. A request from someone who wasn't signed in is about nobody we
// know. `r` is the table's alias.
const requestIn = (places, r, values) => `(CASE
  WHEN ${r}.for_student_id IS NOT NULL THEN ${personIn(places, `${r}.for_student_id`, values)}
  WHEN ${r}.class_id IS NOT NULL THEN ${classIn(places, `${r}.class_id`, values)}
  ELSE ${personIn(places, `${r}.student_id`, values)} END)`;

async function test(sql, places, id) {
  if (!places || !UUID.test(id)) return false;
  const values = [id];
  return (await query(`SELECT ${sql(places, '$1::uuid', values)} AS yes`, values)).rows[0].yes;
}

// covers: does a limited role of theirs reach this student? reaches: that, or a
// permission without a limit, which reaches everyone. Classroom permissions without a
// limit mean the person's own classes, which the caller checks itself, so for those
// ask covers().
const covers = (user, id, ...permissions) => test(personIn, limitsOf(user, ...permissions), id);
const coversRequest = (user, id, ...permissions) => test((at, _id, values) =>
  `EXISTS (SELECT 1 FROM unblock_requests ur WHERE ur.id = $1::uuid AND ${requestIn(at, 'ur', values)})`, limitsOf(user, ...permissions), id);
const coversClass = (user, id, ...permissions) => test(classIn, limitsOf(user, ...permissions), id);
async function reaches(user, id, ...permissions) {
  const { can } = require('./permissions');
  return permissions.some(p => can(user, p)) || covers(user, id, ...permissions);
}

// For lists: '' without a limit, or ' AND <in the places>'.
function andReach(user, permission, id, values, kind = personIn) {
  const { can } = require('./permissions');
  return can(user, permission) ? '' : ` AND ${kind(limitsOf(user, permission), id, values)}`;
}

// --- Setting them -------------------------------------------------------------

// What a super admin sent for one role: null for the whole district, or
// { schools: [id], ous: [path] }. Returns rows for role_places.
async function read(limit) {
  if (limit === null) return null;
  const { schools = [], ous = [] } = limit || {};
  if (![schools, ous].every(l => Array.isArray(l) && l.length <= 200 && l.every(x => typeof x === 'string'))) throw fail('Choose schools or Google OUs');
  const { rows } = await query('SELECT id AS school_id, NULL AS ou, name FROM schools WHERE id::text = ANY($1) AND is_active ORDER BY name', [schools]);
  if (rows.length !== new Set(schools).size) throw fail('One of these schools no longer exists. Close this window and try again.');
  const paths = [...new Set(ous.map(ou => normalizePrefix(ou)))];
  if (paths.includes(null)) throw fail('That isn\'t a Google OU. To cover everyone, choose Whole District.');
  const places = [...rows, ...paths.map(ou => ({ school_id: null, ou, name: ou }))];
  if (!places.length) throw fail('Choose at least one school or Google OU, or Whole District');
  return places;
}

// limits: Map of role id to what read() returned. Roles that the person keeps and
// that aren't in it keep the limit they have.
async function save(client, userId, keptRoleIds, limits, actorId) {
  await client.query('DELETE FROM role_limits WHERE user_id = $1 AND (role_id <> ALL($2::uuid[]) OR role_id = ANY($3::uuid[]))',
    [userId, keptRoleIds, [...limits.keys()]]);
  for (const [roleId, places] of limits) {
    if (!places) continue;
    await client.query('INSERT INTO role_limits (user_id, role_id, created_by) VALUES ($1, $2, $3)', [userId, roleId, actorId]);
    for (const p of places) {
      await client.query('INSERT INTO role_places (user_id, role_id, school_id, ou, name) VALUES ($1, $2, $3, $4, $5)',
        [userId, roleId, p.school_id, p.ou, p.name]);
    }
  }
}

// --- Showing them -------------------------------------------------------------

// A place is gone when its school was deleted or archived, or when Google has no
// such OU any more.
const GONE = (ous) => `(CASE WHEN rp.ou IS NULL THEN s.id IS NULL ELSE NOT (rp.ou = ANY(${ous})
  OR EXISTS (SELECT 1 FROM unnest(${ous}) AS k(ou) WHERE starts_with(k.ou, rp.ou || '/'))) END)`;

// { userId: { roleId: [{ school_id, ou, name, gone }] } }. An empty list covers nobody.
async function limitsFor(userIds) {
  if (!userIds.length) return {};
  const { rows } = await query(
    `SELECT l.user_id, l.role_id, COALESCE(json_agg(json_build_object('school_id', s.id, 'ou', rp.ou, 'name', COALESCE(s.name, rp.name), 'gone', ${GONE('$2::text[]')})
              ORDER BY rp.ou NULLS FIRST, rp.name) FILTER (WHERE rp.id IS NOT NULL), '[]') AS places
     FROM role_limits l LEFT JOIN role_places rp USING (user_id, role_id)
     LEFT JOIN schools s ON s.id = rp.school_id AND s.is_active
     WHERE l.user_id = ANY($1::uuid[]) GROUP BY l.user_id, l.role_id`, [userIds, await knownOus()]);
  const out = {};
  for (const r of rows) (out[r.user_id] ||= {})[r.role_id] = r.places;
  return out;
}

const knownOus = () => require('./policyMap').ouPaths();

// People with a limited role that lost a place, for the notice to super admins.
async function lost() {
  const { rows } = await query(
    `SELECT u.id, COALESCE(u.full_name, u.email) AS name, r.name AS role, array_agg(rp.name ORDER BY rp.name) AS places
     FROM role_places rp JOIN users u ON u.id = rp.user_id AND u.is_active IS NOT FALSE JOIN custom_roles r ON r.id = rp.role_id
     LEFT JOIN schools s ON s.id = rp.school_id AND s.is_active
     WHERE ${GONE('$1::text[]')}
       AND (r.base_role = u.role OR EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.role_id = r.id))
     GROUP BY u.id, r.name ORDER BY 2 LIMIT 50`, [await knownOus()]);
  return rows;
}

// What can be chosen, with how many students each reaches.
async function choices() {
  const [{ rows: schools }, { rows: counts }, paths] = await Promise.all([
    query(`SELECT s.id, s.name, COUNT(DISTINCT u.id)::int AS students FROM schools s
           LEFT JOIN user_schools us ON us.school_id = s.id LEFT JOIN users u ON u.id = us.user_id AND u.role = 'student' AND u.is_active IS NOT FALSE
           WHERE s.is_active GROUP BY s.id ORDER BY s.name`),
    query(`SELECT google_ou AS ou, COUNT(*)::int AS students FROM users WHERE role = 'student' AND is_active IS NOT FALSE AND google_ou <> '' GROUP BY 1`),
    knownOus(),
  ]);
  // Every level above a known OU can be chosen too.
  const all = new Set(paths.flatMap(p => p.split('/').filter(Boolean).map((_, i, parts) => `/${parts.slice(0, i + 1).join('/')}`)));
  const students = new Map();
  for (const { ou, students: n } of counts) {
    const parts = ou.split('/').filter(Boolean);
    parts.forEach((_, i) => { const at = `/${parts.slice(0, i + 1).join('/')}`; students.set(at, (students.get(at) || 0) + n); });
  }
  return { schools, ous: [...all].sort((a, b) => a.localeCompare(b)).map(path => ({ path, students: students.get(path) || 0 })) };
}

// The schools with someone in the places: the chosen ones, and those of people in the OUs.
async function schoolsIn(places) {
  const values = [];
  const { rows } = await query(
    `SELECT s.id FROM schools s WHERE s.is_active AND (s.id = ANY($3::uuid[])
       OR EXISTS (SELECT 1 FROM user_schools us WHERE us.school_id = s.id AND us.user_id IN ${peopleIn(places, values)}))`, [...values, places.schools]);
  return rows.map(r => r.id);
}

// The names of some places, for a report. Schools that are gone are left out.
async function namesOf({ schools, ous }) {
  const { rows } = await query('SELECT name FROM schools WHERE id = ANY($1::uuid[]) AND is_active ORDER BY name', [schools]);
  return [...rows.map(r => r.name), ...[...ous].sort()];
}

// The names of everything a person's limited roles cover, for the top of a page.
async function namesFor(userId) {
  const roles = (await limitsFor([userId]))[userId] || {};
  return [...new Set(Object.values(roles).flat().filter(p => !p.gone).map(p => p.ou ? p.ou.split('/').at(-1) : p.name))].sort();
}

module.exports = {
  limitsOf, personIn, peopleIn, classIn, requestIn, covers, coversClass, coversRequest, reaches, andReach, read, save, limitsFor, lost, choices, namesOf, schoolsIn, namesFor,
};
