// Which classes and students someone's Classroom permissions reach, besides the
// classes they teach.
//
// Two permissions are needed: one that reaches past their own classes (classes.view
// to see, any_class.edit to act) and the Classroom permission itself. A role can
// limit either of them to some schools or OUs (services/places.js). Then the class has
// to be in the places of both, so no role widens what another one limits.
//
// Everyone in a class of a chosen school counts, also a student of another school:
// they sit in that class. Elsewhere in ClassGuard the student isn't shown.
const { query } = require('../db');
const { can } = require('./permissions');
const { limitsOf, personIn, classIn } = require('./places');

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// The ways in: each is a list of places that all have to cover the class. An empty
// one covers every class, and no way in means only their own classes.
function waysIn(user, wide, permissions) {
  const outer = can(user, wide) ? [] : user.limits?.[wide] ? [user.limits[wide]] : null;
  if (!outer) return [];
  return permissions.flatMap(p => {
    if (p === wide) return [outer];
    const inner = user.classPlaces?.[p] || (can(user, p) ? null : user.limits?.[p]);
    return inner ? [[...outer, inner]] : can(user, p) ? [outer] : [];
  });
}
const everywhere = ways => ways.some(w => !w.length);

const classSql = (ways, id, values) => (everywhere(ways) ? 'true'
  : `(${ways.map(w => w.map(at => classIn(at, id, values)).join(' AND ')).join(' OR ') || 'false'})`);
const personSql = (ways, id, values) => (everywhere(ways) ? 'true'
  : `(${ways.map(w => w.map(at => personIn(at, id, values)).join(' AND ')).join(' OR ') || 'false'})`);
const studentSql = (ways, id, values) => (everywhere(ways) ? 'true'
  : `(${ways.map(w => `(${w.map(at => personIn(at, id, values)).join(' AND ')})
      OR EXISTS (SELECT 1 FROM class_members rm JOIN classes rc ON rc.id = rm.class_id AND rc.archived_at IS NULL
                 WHERE rm.student_id = ${id} AND ${w.map(at => classIn(at, 'rm.class_id', values)).join(' AND ')})`).join(' OR ') || 'false'})`);

// What a request may see or do, from the permissions that let it in (requirePermission).
const waysOf = req => waysIn(req.user, req.method === 'GET' ? 'classes.view' : 'any_class.edit', req.allowedBy || []);

const classReached = (ways, classId) => ask(ways, classSql, classId);
// Past the classes they teach, which the caller looks at itself.
const reachesClass = (req, classId) => classReached(waysOf(req), classId);
// May they use this permission in this class? Also when it isn't what let them in.
async function mayActIn(user, classId, permission) {
  if (!can(user, permission)) return false;
  return await teaches(user, classId) || mayActPast(user, classId, permission);
}
// The same, apart from the classes they teach.
const mayActPast = (user, classId, permission) => classReached(waysIn(user, 'any_class.edit', [permission]), classId);
const teaches = async (user, classId) => (await query(
  'SELECT 1 FROM class_staff WHERE class_id::text = $1 AND user_id = $2', [String(classId), user.userId])).rows.length > 0;

// The same as opening the class page, for live updates.
const maySeeClass = async (user, classId) => (can(user, 'my_classes.view') && await teaches(user, classId))
  || classReached(waysIn(user, 'classes.view', ['my_classes.view', 'classes.view']), classId);

const ask = async (ways, sql, id) => {
  if (everywhere(ways)) return true;
  if (!ways.length || !UUID.test(id)) return false;
  const values = [id];
  return (await query(`SELECT ${sql(ways, '$1::uuid', values)} AS yes`, values)).rows[0].yes;
};
// Is this lockdown test within reach? One that was given in a class belongs to that
// class. It is also within reach of whoever covers the student, but not of someone who
// only has the student in another class.
const reachesTest = async (req, test) => await ask(waysOf(req), personSql, test.student_id)
  || (!!test.class_id && ask(waysOf(req), classSql, test.class_id));
const testSql = (ways, t, values) => `(${personSql(ways, `${t}.student_id`, values)} OR ${classSql(ways, `${t}.class_id`, values)})`;

// May a role with this permission for some places only also use it on this student,
// because they sit in a class there?
const seesInClass = async (user, studentId, permission) => !!limitsOf(user, permission)
  && ask(waysIn(user, 'classes.view', [permission]), studentSql, studentId);

// Are all of these students on a roster of theirs, or within reach?
async function reachesStudents(req, ids) {
  const ways = waysOf(req);
  if (everywhere(ways)) return true;
  const wanted = [...new Set(ids.map(String))];
  if (!wanted.every(id => UUID.test(id))) return false;
  const values = [wanted, req.user.userId];
  const { rows: [{ n }] } = await query(
    `SELECT COUNT(*)::int AS n FROM unnest($1::uuid[]) AS w(id)
     WHERE EXISTS (SELECT 1 FROM class_members cm JOIN class_staff cs ON cs.class_id = cm.class_id AND cs.user_id = $2 WHERE cm.student_id = w.id)
        OR ${studentSql(ways, 'w.id', values)}`, values);
  return n === wanted.length;
}

module.exports = { waysIn, waysOf, everywhere, classSql, studentSql, reachesClass, mayActIn, mayActPast, maySeeClass, reachesStudents, reachesTest, testSql, seesInClass };
