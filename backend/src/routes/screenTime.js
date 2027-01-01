const { Router } = require('express');
const { authenticate }   = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { can } = require('../services/permissions');
const { teacherOwnsStudent } = require('../services/teacherRoster');
const { limitsOf, reaches } = require('../services/places');
const { getTimeZone } = require('../services/schoolTime');
const screenTime = require('../services/screenTime');

const router = Router();

// Pure recording/reporting — no limits or enforcement. How time is counted is
// in services/screenTime.js. iPads are out of scope: Apple does not expose
// comparable usage data to MDM at any level.

// ---------------------------------------------------------------------------
// GET /api/v1/screen-time/summary?from=&to=&limit=&offset=
// Per-student total active minutes in the range — the "who's a heavy user"
// list view. Teachers are roster-limited like every other student-data
// endpoint in this codebase.
// ---------------------------------------------------------------------------
router.get('/summary', authenticate, requirePermission('screen_time.view', 'class_activity.view', { places: true }), async (req, res) => {
  const from   = req.query.from ? new Date(req.query.from) : new Date(Date.now() - 7 * 86400_000);
  const to     = req.query.to   ? new Date(req.query.to)   : new Date();
  const limit  = Math.min(parseInt(req.query.limit) || 50, 200);
  const offset = parseInt(req.query.offset) || 0;

  const teacherId = can(req.user, 'screen_time.view') ? null : req.user.userId;
  const students = await screenTime.totals({ from, to, teacherId, places: limitsOf(req.user, 'screen_time.view'), limit, offset });
  res.json({ from, to, students });
});

// ---------------------------------------------------------------------------
// GET /api/v1/screen-time/daily?student_id=&from=&to=
// Per-day active-minute breakdown for one student (chart/drill-down).
// Days are the school's.
// ---------------------------------------------------------------------------
router.get('/daily', authenticate, requirePermission('screen_time.view', 'class_activity.view', { places: true }), async (req, res) => {
  const { student_id } = req.query;
  if (!student_id) return res.status(400).json({ error: 'student_id is required' });

  if (!(await reaches(req.user, student_id, 'screen_time.view')) && !(await teacherOwnsStudent(req.user.userId, student_id))) {
    return res.status(403).json({ error: 'This student is not on one of your rosters' });
  }

  const from = req.query.from ? new Date(req.query.from) : new Date(Date.now() - 30 * 86400_000);
  const to   = req.query.to   ? new Date(req.query.to)   : new Date();

  const days = await screenTime.byDay(student_id, from, to, await getTimeZone());
  res.json({ student_id, from, to, days });
});

module.exports = router;
