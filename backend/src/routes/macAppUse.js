// Reports on the apps used on Macs. Teachers only see their own students.
const { Router } = require('express');
const { query }  = require('../db');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { can }    = require('../services/permissions');

const router = Router();
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isDate = (v) => DATE.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

// GET /summary?from=2026-12-01&to=2026-12-07&school_id=&class_id=&student_id=&serial=
router.get('/summary', authenticate, requirePermission('mac_app_use.view', 'class_activity.view'), async (req, res) => {
  const { from, to, school_id, class_id, student_id, serial } = req.query;
  if (!isDate(from) || !isDate(to)) return res.status(400).json({ error: 'from and to must be dates' });
  for (const id of [school_id, class_id, student_id]) {
    if (id && !UUID.test(id)) return res.status(400).json({ error: 'Not a valid id' });
  }
  const params = [from, to];
  const where  = ['a.day BETWEEN $1::date AND $2::date'];
  const add = (sql, value) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
  if (!can(req.user, 'mac_app_use.view')) {
    add(`a.user_id IN (SELECT cm.student_id FROM class_members cm JOIN classes c ON c.id = cm.class_id WHERE c.teacher_id = ?)`, req.user.userId);
  }
  if (school_id)  add('a.user_id IN (SELECT user_id FROM user_schools WHERE school_id = ?)', school_id);
  if (class_id)   add('a.user_id IN (SELECT student_id FROM class_members WHERE class_id = ?)', class_id);
  if (student_id) add('a.user_id = ?', student_id);
  if (serial)     add('a.user_id IS NULL AND a.serial_number = ?', String(serial));
  const filter = where.join(' AND ');

  const [apps, people, [total]] = (await Promise.all([
    query(
      `SELECT a.app_id, (array_agg(a.app_name ORDER BY a.day DESC))[1] AS app_name, SUM(a.seconds)::float8 AS seconds,
         COUNT(DISTINCT COALESCE(a.user_id::text, a.serial_number))::int AS people
       FROM mac_app_use a WHERE ${filter} GROUP BY a.app_id ORDER BY seconds DESC, a.app_id LIMIT 100`, params),
    // A Mac that isn't assigned to anyone is listed by itself.
    query(
      `SELECT p.user_id, p.serial_number, u.full_name, u.email, m.computer_name, p.seconds, p.days
       FROM (
         SELECT a.user_id, CASE WHEN a.user_id IS NULL THEN a.serial_number END AS serial_number,
           SUM(a.seconds)::float8 AS seconds, COUNT(DISTINCT a.day)::int AS days
         FROM mac_app_use a WHERE ${filter} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 200
       ) p
       LEFT JOIN users u ON u.id = p.user_id
       LEFT JOIN mac_app_devices m ON m.serial_number = p.serial_number
       ORDER BY p.seconds DESC`, params),
    query(
      `SELECT COALESCE(SUM(a.seconds), 0)::float8 AS seconds,
         COUNT(DISTINCT COALESCE(a.user_id::text, a.serial_number))::int AS people
       FROM mac_app_use a WHERE ${filter}`, params),
  ])).map(r => r.rows);
  res.json({ apps, people, total });
});

module.exports = router;
