// "View a student's browser" feature — two distinct access paths sharing
// the same frame-relay mechanism (frames are never persisted to disk/DB,
// see /extension/liveview-frame — this is meant to feel like a live look,
// not a permanent record, for either path):
//
// - live_view permission: not roster-scoped, any student,
//   meant for privacy-sensitive spot-checks. Logged to device_view_audit
//   (append-only, migration 051), same as always.
// - class_screens permission (teachers): roster-scoped via teacherOwnsStudent(), meant for routine
//   full-screen viewing of one of their own students during an active
//   lesson. Logged to teacher_actions instead — the routine classroom-
//   accountability log lock/unlock/open-tab/close-tab already write to,
//   a different accountability category than the admin audit trail.
//
// Each table doubles as its own session-state source: the most recent
// start/stop row for a given (viewer, student) pair IS whether a session
// is currently considered active, no separate table needed for either path.
const { Router } = require('express');
const { pool, query } = require('../db');
const { authenticate }   = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { can } = require('../services/permissions');
const { covers } = require('../services/places');
const { teacherOwnsStudent, teachesClass } = require('../services/teacherRoster');
const { reachesClass, seesInClass } = require('../services/classReach');
const events = require('../events');
const { logDeviceView } = require('../services/deviceViewAudit');
const personFilter = require('../services/personFilter');

const router = Router();
const auth = [authenticate, requirePermission('live_view.view', 'class_screens.view', { places: true })];
const broadcastAuth = [authenticate, requirePermission('class_control.edit')];
const adminAuth = [authenticate, requirePermission('device_view_audit')];

function isAdminViewer(req) {
  return can(req.user, 'live_view.view') || req.inPlaces === true;
}

// live_view covers any student, or those in the places the role is limited to and in
// the classes there;
// without it, only the person's own rosters.
async function requireLiveViewAccess(req, res, next) {
  req.inPlaces = await covers(req.user, req.params.studentId, 'live_view.view') || await seesInClass(req.user, req.params.studentId, 'live_view.view');
  if (isAdminViewer(req)) return next();
  if (!(await teacherOwnsStudent(req.user.userId, req.params.studentId))) {
    return res.status(403).json({ error: 'This student is not on one of your rosters' });
  }
  return next();
}

async function logTeacherLiveView(req, student_id, action_type, detail = null) {
  let classId = null;
  try {
    const { rows } = await query(
      `SELECT cm.class_id FROM class_members cm
       JOIN classes c ON c.id = cm.class_id
       WHERE cm.student_id = $1 AND c.id IN (SELECT class_id FROM class_staff WHERE user_id = $2) LIMIT 1`,
      [student_id, req.user.userId]
    );
    classId = rows[0]?.class_id || null;
  } catch { /* best-effort, audit log shouldn't block the action */ }
  await query(
    `INSERT INTO teacher_actions (teacher_id, student_id, class_id, action_type, detail)
     VALUES ($1, $2, $3, $4, $5)`,
    [req.user.userId, student_id, classId, action_type, detail ? JSON.stringify(detail) : null]
  ).catch(() => {});
}

async function getActiveSession(req, studentId) {
  if (isAdminViewer(req)) {
    const { rows: [last] } = await pool.query(
      `SELECT action, created_at FROM device_view_audit
       WHERE viewer_id = $1 AND student_id = $2 AND action IN ('live_view_started', 'live_view_stopped')
       ORDER BY created_at DESC LIMIT 1`,
      [req.user.userId, studentId]
    );
    return last?.action === 'live_view_started' ? last : null;
  }
  const { rows: [last] } = await pool.query(
    `SELECT action_type AS action, created_at FROM teacher_actions
     WHERE teacher_id = $1 AND student_id = $2 AND action_type IN ('live_view', 'live_view_stop')
     ORDER BY created_at DESC LIMIT 1`,
    [req.user.userId, studentId]
  );
  return last?.action === 'live_view' ? last : null;
}

// POST /api/v1/live-view/:studentId/start
router.post('/:studentId/start', ...auth, requireLiveViewAccess, async (req, res) => {
  const { studentId } = req.params;
  const { rows: [student] } = await pool.query(
    `SELECT id FROM users WHERE id = $1 AND role = 'student'`, [studentId]
  );
  if (!student) return res.status(404).json({ error: 'Student not found' });

  try {
    if (isAdminViewer(req)) {
      await logDeviceView({ viewerId: req.user.userId, studentId, action: 'live_view_started' });
    } else {
      await logTeacherLiveView(req, studentId, 'live_view');
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/v1/live-view/:studentId/stop
router.post('/:studentId/stop', ...auth, requireLiveViewAccess, async (req, res) => {
  const { studentId } = req.params;
  const active = await getActiveSession(req, studentId);
  const durationSeconds = active
    ? Math.round((Date.now() - new Date(active.created_at).getTime()) / 1000)
    : null;

  try {
    if (isAdminViewer(req)) {
      await logDeviceView({
        viewerId: req.user.userId, studentId, action: 'live_view_stopped',
        detail: { duration_seconds: durationSeconds },
      });
    } else {
      await logTeacherLiveView(req, studentId, 'live_view_stop', { duration_seconds: durationSeconds });
    }
    res.json({ ok: true, duration_seconds: durationSeconds });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/v1/live-view/:studentId/frame
// Asks the student's extension for one more frame. Requires an active
// session (started via /start) so a frame can never be requested without
// a corresponding audit row already on record.
// Body (optional): { size: 'thumb' } — a downscaled frame for the class
// thumbnail grid instead of a full-resolution one.
router.post('/:studentId/frame', ...auth, requireLiveViewAccess, async (req, res) => {
  const { studentId } = req.params;
  const active = await getActiveSession(req, studentId);
  if (!active) {
    return res.status(403).json({ error: 'No active live-view session for this student — call /start first' });
  }

  const size = req.body?.size === 'thumb' ? 'thumb' : 'full';
  events.emit('admin:liveview_request', { studentId, viewerId: req.user.userId, size });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// GET /api/v1/live-view/audit — the accountability backstop itself: every
// row ever written to device_view_audit (live view + screenshot viewing),
// read-only, no delete route anywhere. See migration 051 for why the table
// itself also can't be altered even with direct database access. Admin-only
// (not part of the shared `auth` above) — this is district-wide, unscoped
// to any one teacher's roster, and mixes in admin-only screenshot-viewing
// history alongside live-view, a different privacy category than a
// teacher's own `teacher_actions` history.
// ---------------------------------------------------------------------------
router.get('/audit', ...adminAuth, async (req, res) => {
  const { viewer_id, student_id, viewer, student, action, limit = 100, offset = 0 } = req.query;
  const conditions = [];
  const params = [];

  if (viewer_id)  { conditions.push(`viewer_id = $${params.length+1}`);  params.push(viewer_id); }
  if (student_id) { conditions.push(`student_id = $${params.length+1}`); params.push(student_id); }
  if (viewer)     conditions.push(personFilter(['viewer_name', 'viewer_email'], viewer, params));
  if (student)    conditions.push(personFilter(['student_name', 'student_email'], student, params));
  if (action)     { conditions.push(`action = $${params.length+1}`);     params.push(action); }

  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  try {
    const { rows } = await pool.query(
      `SELECT * FROM device_view_audit ${where}
       ORDER BY created_at DESC LIMIT $${params.length+1} OFFSET $${params.length+2}`,
      [...params, limit, offset]
    );
    const { rows: [{ count }] } = await pool.query(
      `SELECT COUNT(*) FROM device_view_audit ${where}`, params
    );
    res.json({ entries: rows, total: parseInt(count, 10) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Screen broadcasting — teacher shares their OWN screen (via the standard
// getDisplayMedia() Web API, captured in their own browser tab) to every
// student in a class at once. Doesn't need WebRTC/a signaling server: same
// frame-relay trick as Live View, just inverted — the teacher's browser
// periodically POSTs a captured frame instead of the extension doing it,
// and it fans out to the WHOLE roster instead of one viewer.
//
// Deliberately scoped to "teacher's own screen" only for now — broadcasting
// a specific STUDENT's screen to the rest of the class would need real
// session-state tracking (is student X's live view currently also being
// relayed to class Y) on top of what Live View already has, and isn't
// built here; teacher's-own-screen is the more common, standard
// interpretation of "screen broadcasting" in a classroom tool.
// ---------------------------------------------------------------------------
async function requireClassOwnership(req, res, next) {
  const { rows: [cls] } = await pool.query('SELECT 1 FROM classes WHERE id = $1', [req.params.classId]);
  if (!cls) return res.status(404).json({ error: 'Class not found' });
  if (!(await teachesClass(req.user.userId, req.params.classId)) && !(await reachesClass(req, req.params.classId))) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
}

async function logBroadcastAction(req, action_type) {
  await pool.query(
    `INSERT INTO teacher_actions (teacher_id, student_id, class_id, action_type)
     VALUES ($1, NULL, $2, $3)`,
    [req.user.userId, req.params.classId, action_type]
  ).catch(() => {});
}

// POST /api/v1/live-view/class-broadcast/:classId/start
router.post('/class-broadcast/:classId/start', ...broadcastAuth, requireClassOwnership, async (req, res) => {
  await logBroadcastAction(req, 'broadcast_start');
  res.json({ ok: true });
});

// POST /api/v1/live-view/class-broadcast/:classId/frame  { data_url }
router.post('/class-broadcast/:classId/frame', ...broadcastAuth, requireClassOwnership, async (req, res) => {
  const { data_url } = req.body;
  if (!data_url || !/^data:image\/(png|jpeg|webp);base64,/.test(data_url)) {
    return res.status(400).json({ error: 'invalid data_url format' });
  }
  const MAX_FRAME_BYTES = 10 * 1024 * 1024;
  // Rough byte-size check on the base64 payload without fully decoding it.
  if (data_url.length * 0.75 > MAX_FRAME_BYTES) {
    return res.status(400).json({ error: 'frame too large (max 10 MB)' });
  }

  const { rows: [teacher] } = await pool.query('SELECT full_name FROM users WHERE id = $1', [req.user.userId]);
  events.emit('class:broadcast_frame', {
    classId: req.params.classId,
    teacherName: teacher?.full_name || 'Your teacher',
    dataUrl: data_url,
  });
  res.json({ ok: true });
});

// POST /api/v1/live-view/class-broadcast/:classId/end
router.post('/class-broadcast/:classId/end', ...broadcastAuth, requireClassOwnership, async (req, res) => {
  await logBroadcastAction(req, 'broadcast_end');
  events.emit('class:broadcast_end', { classId: req.params.classId });
  res.json({ ok: true });
});

module.exports = router;
