// Reports on the apps used on Macs. Teachers only see their own students, and
// a role limited to some schools or OUs only the people there.
const { Router } = require('express');
const { query }  = require('../db');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { can }    = require('../services/permissions');
const { limitsOf, personIn } = require('../services/places');

const { joinSessions } = require('../services/macAppUse');

const router = Router();
const MAX_APPS = 500;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isDate = (v) => DATE.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

// What this request may see and asks for, as { params, filter }. Answers a wrong one by itself.
function scope(req, res, asked = req.query) {
  const { from, to, school_id, class_id, student_id, serial } = asked;
  if (!isDate(from) || !isDate(to)) return void res.status(400).json({ error: 'from and to must be dates' });
  for (const id of [school_id, class_id, student_id]) {
    if (id && !UUID.test(id)) return void res.status(400).json({ error: 'Not a valid id' });
  }
  const params = [from, to];
  const where  = ['a.day BETWEEN $1::date AND $2::date'];
  const add = (sql, value) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
  if (!can(req.user, 'mac_app_use.view')) {
    params.push(can(req.user, 'class_activity.view') ? req.user.userId : null);
    where.push(`(a.user_id IN (SELECT cm.student_id FROM class_members cm JOIN class_staff cs ON cs.class_id = cm.class_id WHERE cs.user_id = $${params.length})
      OR ${personIn(limitsOf(req.user, 'mac_app_use.view'), 'a.user_id', params)})`);
  }
  if (school_id)  add('a.user_id IN (SELECT user_id FROM user_schools WHERE school_id = ?)', school_id);
  if (class_id)   add('a.user_id IN (SELECT student_id FROM class_members WHERE class_id = ?)', class_id);
  if (student_id) add('a.user_id = ?', student_id);
  if (serial)     add('a.user_id IS NULL AND a.serial_number = ?', String(serial));
  return { params, filter: where.join(' AND ') };
}
const mayView = [authenticate, requirePermission('mac_app_use.view', 'class_activity.view', { places: true })];

// GET /summary?from=2026-12-01&to=2026-12-07&school_id=&class_id=&student_id=&serial=
// seconds: in front. background_seconds: open behind another app, which never
// adds to the time of a person or to the total.
router.get('/summary', ...mayView, async (req, res) => {
  const scoped = scope(req, res);
  if (!scoped) return;
  const { params, filter } = scoped;
  const onePerson = req.query.student_id || req.query.serial;

  const [apps, people, [total], days] = (await Promise.all([
    query(
      `SELECT a.app_id, (array_agg(a.app_name ORDER BY a.day DESC))[1] AS app_name, SUM(a.seconds)::float8 AS seconds,
         SUM(a.background_seconds)::float8 AS background_seconds,
         COUNT(DISTINCT COALESCE(a.user_id::text, a.serial_number))::int AS people
       FROM app_use a WHERE ${filter} GROUP BY a.app_id ORDER BY seconds DESC, background_seconds DESC, a.app_id LIMIT ${MAX_APPS}`, params),
    // A Mac that isn't assigned to anyone is listed by itself.
    query(
      `SELECT p.user_id, p.serial_number, u.full_name, u.email, m.computer_name, p.seconds, p.days
       FROM (
         SELECT a.user_id, CASE WHEN a.user_id IS NULL THEN a.serial_number END AS serial_number,
           SUM(a.seconds)::float8 AS seconds, COUNT(DISTINCT a.day)::int AS days
         FROM app_use a WHERE ${filter} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 200
       ) p
       LEFT JOIN users u ON u.id = p.user_id
       LEFT JOIN mac_app_devices m ON m.serial_number = p.serial_number
       ORDER BY p.seconds DESC`, params),
    query(
      `SELECT COALESCE(SUM(a.seconds), 0)::float8 AS seconds,
         COUNT(DISTINCT COALESCE(a.user_id::text, a.serial_number))::int AS people
       FROM app_use a WHERE ${filter}`, params),
    onePerson ? query(
      `SELECT a.day::text AS day, SUM(a.seconds)::float8 AS seconds
       FROM app_use a WHERE ${filter} GROUP BY a.day ORDER BY a.day DESC`, params) : { rows: [] },
  ])).map(r => r.rows);
  res.json({ apps, people, total, days });
});

// GET /timeline?day=2026-12-01&student_id=|serial=
// When each app was in front on one day.
router.get('/timeline', ...mayView, async (req, res) => {
  const { day, student_id, serial } = req.query;
  if (!student_id && !serial) return res.status(400).json({ error: 'Choose a student or a Mac' });
  const scoped = scope(req, res, { from: day, to: day, student_id, serial });
  if (!scoped) return;
  const { rows } = await query(
    `SELECT a.app_id, a.app_name, a.serial_number, EXTRACT(EPOCH FROM lower(r))::float8 AS started, EXTRACT(EPOCH FROM upper(r))::float8 AS ended
     FROM app_use a, unnest(a.in_front) AS r WHERE ${scoped.filter}`, scoped.params
  );
  res.json(joinSessions(rows));
});

module.exports = router;
