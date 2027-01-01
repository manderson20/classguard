// Teachers block apps on their students' Macs. Locking a Mac goes through the
// same Lock button and route as Chrome (routes/extension.js).
const { Router } = require('express');
const { query }  = require('../db');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { can } = require('../services/permissions');
const macControl = require('../services/macControl');
const { mainId } = require('../services/appFamilies');
const { teachesClass } = require('../services/teacherRoster');
const { reachesClass } = require('../services/classReach');

const router = Router();
const auth = [authenticate, requirePermission('class_control.edit')];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MINUTES = [30, 60, 120, 240];

// Loads the class into req.classId and its students into req.members.
async function ownClass(req, res, next) {
  const classId = req.params.classId;
  if (!UUID.test(classId)) return res.status(400).json({ error: 'Unknown class' });
  const { rows: [cls] } = await query('SELECT 1 FROM classes WHERE id = $1', [classId]);
  if (!cls) return res.status(404).json({ error: 'Class not found' });
  if (!(await teachesClass(req.user.userId, classId)) && !(await reachesClass(req, classId))) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const { rows } = await query('SELECT student_id FROM class_members WHERE class_id = $1', [classId]);
  req.classId = classId;
  req.members = rows.map(r => r.student_id);
  next();
}

// Without a list, everyone in the class. null: someone isn't in this class.
function chosen(req) {
  const ids = req.body?.student_ids;
  if (ids === undefined) return req.members;
  if (!Array.isArray(ids) || !ids.length || !ids.every(id => req.members.includes(id))) return null;
  return [...new Set(ids)];
}

// GET /api/v1/mac-control/:classId/apps — what can be blocked, and what is.
router.get('/:classId/apps', ...auth, ownClass, async (req, res) => {
  const open = await macControl.openApps(req.members);
  const { rows: recent } = can(req.user, 'class_activity.view') || can(req.user, 'mac_app_use.view')
    ? await query(
      `SELECT app_id AS id, MAX(app_name) AS name FROM app_use
       WHERE user_id = ANY($1) AND day > CURRENT_DATE - 30 GROUP BY app_id ORDER BY SUM(seconds) DESC LIMIT 100`, [req.members])
    : { rows: [] };
  const { rows: blocks } = await query(
    `SELECT app_id AS id, MAX(app_name) AS name, array_agg(student_id) AS student_ids, MAX(expires_at) AS expires_at
     FROM mac_app_blocks WHERE class_id = $1 AND expires_at > NOW() GROUP BY app_id ORDER BY 2`, [req.classId]
  );
  const known = new Set(open.map(a => a.id));
  // The same app on a Mac and a PC is listed once.
  const more = recent.map(a => ({ ...a, id: mainId(a.id) }))
    .filter(a => macControl.canBlock(a.id) && !known.has(a.id) && known.add(a.id));
  res.json({
    macs:   req.members.filter(macControl.isConnected).length,
    open,
    recent: more,
    blocks,
  });
});

// POST /api/v1/mac-control/:classId/blocks  { app_id, app_name, minutes, student_ids? }
router.post('/:classId/blocks', ...auth, ownClass, async (req, res) => {
  const { minutes } = req.body || {};
  const appId = macControl.clean(req.body?.app_id, 200);
  const appName = macControl.clean(req.body?.app_name, 100) || appId;
  if (!appId) return res.status(400).json({ error: 'app_id required' });
  if (!macControl.canBlock(appId)) return res.status(400).json({ error: `${appName} can't be blocked, because the computer needs it` });
  if (!MINUTES.includes(minutes)) return res.status(400).json({ error: `minutes must be one of ${MINUTES.join(', ')}` });
  const students = chosen(req);
  if (!students) return res.status(400).json({ error: 'Choose students in this class' });
  if (!students.length) return res.status(400).json({ error: 'This class has no students' });
  await macControl.blockApp({ studentIds: students, classId: req.classId, appId, appName, minutes, userId: req.user.userId });
  await query(
    `INSERT INTO teacher_actions (teacher_id, student_id, class_id, action_type, detail)
     SELECT $1, s, $2, 'mac_block_app', $4 FROM unnest($3::uuid[]) s`, [req.user.userId, req.classId, students, `${appName} (${appId}), ${minutes} min`]
  );
  res.status(201).json({ ok: true, students: students.length });
});

// DELETE /api/v1/mac-control/:classId/blocks  { app_id, student_ids? }
router.delete('/:classId/blocks', ...auth, ownClass, async (req, res) => {
  const appId = macControl.clean(req.body?.app_id, 200);
  if (!appId) return res.status(400).json({ error: 'app_id required' });
  const students = chosen(req);
  if (!students) return res.status(400).json({ error: 'Choose students in this class' });
  await macControl.unblockApps({ classId: req.classId, appId, studentIds: students });
  await query(
    `INSERT INTO teacher_actions (teacher_id, student_id, class_id, action_type, detail)
     SELECT $1, s, $2, 'mac_unblock_app', $4 FROM unnest($3::uuid[]) s`, [req.user.userId, req.classId, students, appId]
  );
  res.json({ ok: true });
});

module.exports = router;
