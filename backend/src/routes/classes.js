const { Router } = require('express');
const { query, withTransaction } = require('../db');
const { authenticate } = require('../middleware/auth');
const { requirePermission, ownClassesOnly } = require('../middleware/permissions');
const { invalidatePolicy, invalidatePoliciesForClass } = require('../services/policyResolver');
const { screenLockKey } = require('../services/screenLock');
const macControl = require('../services/macControl');
const { can } = require('../services/permissions');
const { lessonFields, answerError } = require('../services/teacherFilters');
const { recompute: recomputeSchools } = require('../services/schools');
const redis = require('../redis');
const events = require('../events');

const router = Router();

router.use(authenticate);
// Teaching a class (its page and lessons) comes with My Classes, limited to
// the person's own classes unless they can see or act on every class.
// Managing classes themselves (create, rename, delete, members) is 'classes'.
const readClass   = requirePermission('my_classes.view', 'classes.view');
const manageClass = requirePermission('classes');

// GET /api/v1/classes
router.get('/', readClass, async (req, res) => {
  const { userId } = req.user;

  const { rows } = await query(
    `SELECT c.*, u.full_name AS teacher_name,
            COUNT(cm.student_id) AS student_count
     FROM classes c
     JOIN users u ON u.id = c.teacher_id
     LEFT JOIN class_members cm ON cm.class_id = c.id
     WHERE ($1 OR c.teacher_id = $2)
     GROUP BY c.id, u.full_name
     ORDER BY c.name`,
    [!ownClassesOnly(req), userId]
  );
  res.json(rows);
});

// GET /api/v1/classes/:id
router.get('/:id', readClass, async (req, res) => {
  const { userId } = req.user;
  const { rows } = await query(
    `SELECT c.*, u.full_name AS teacher_name, s.name AS school_name
     FROM classes c
     JOIN users u ON u.id = c.teacher_id
     LEFT JOIN schools s ON s.id = c.school_id AND s.is_active
     WHERE c.id = $1`,
    [req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Class not found' });
  if (ownClassesOnly(req) && rows[0].teacher_id !== userId) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const { rows: activeLesson } = await query(
    `SELECT * FROM lesson_sessions WHERE class_id = $1 AND is_active = true LIMIT 1`,
    [req.params.id]
  );
  const focusActive = activeLesson[0] && activeLesson[0].restriction_mode === 'focus';

  // policy_mode mirrors resolvePolicy()'s precedence for what the class
  // pages show: a Penalty Box restriction outranks this class's Focus
  // session. (Lockdown tests are shown separately on the cards.)
  const { rows: memberRows } = await query(
    `SELECT u.id, u.full_name, u.given_name, u.email, u.google_ou, u.photo_url,
            EXISTS (
              SELECT 1 FROM penalty_box pb
              WHERE pb.student_id = u.id AND pb.released_at IS NULL
                AND (pb.expires_at IS NULL OR pb.expires_at > NOW())
            ) AS restricted
     FROM class_members cm
     JOIN users u ON u.id = cm.student_id
     WHERE cm.class_id = $1
     ORDER BY u.full_name`,
    [req.params.id]
  );
  const locked = memberRows.length
    ? await redis.mget(...memberRows.map(m => screenLockKey(m.id))).catch(() => [])
    : [];
  const members = memberRows.map(({ restricted, ...m }, i) => ({
    ...m,
    policy_mode:   restricted ? 'penalty_box' : focusActive ? 'lesson' : 'standard',
    screen_locked: !!locked[i],
    // The ClassGuard Mac app is running, so Lock covers the whole Mac.
    mac_connected: macControl.isConnected(m.id),
  }));

  res.json({ ...rows[0], members, active_lesson: activeLesson[0] || null });
});

// POST /api/v1/classes
router.post('/', manageClass, async (req, res) => {
  const { name, teacher_id, google_classroom_id = null } = req.body;
  if (!name || !teacher_id) return res.status(400).json({ error: 'name and teacher_id required' });

  const { rows } = await query(
    `INSERT INTO classes (name, teacher_id, google_classroom_id)
     VALUES ($1,$2,$3) ON CONFLICT (google_classroom_id) DO NOTHING RETURNING *`,
    [name, teacher_id, google_classroom_id || null]
  );
  if (!rows[0]) return res.status(409).json({ error: 'Another class already has this Google Classroom id' });
  res.status(201).json(rows[0]);
});

// PATCH /api/v1/classes/:id
router.patch('/:id', manageClass, async (req, res) => {
  const allowed = ['name','teacher_id','school_id'];
  const fields  = Object.keys(req.body).filter(k => allowed.includes(k));
  if (fields.length === 0) return res.status(400).json({ error: 'No updatable fields' });
  // Setting a school pins it (school_source 'manual'); clearing it hands the
  // class back to automatic derivation (services/schools.js recompute()).
  if (fields.includes('school_id')) {
    if (req.body.school_id) {
      const { rows: [school] } = await query('SELECT 1 FROM schools WHERE id = $1 AND is_active', [req.body.school_id]);
      if (!school) return res.status(400).json({ error: 'Unknown school' });
    }
    fields.push('school_source');
    req.body.school_source = req.body.school_id ? 'manual' : null;
  }

  // classes has no updated_at column (unlike most other tables in this
  // schema) -- found live 2026-07-01: this route 500'd on every real call,
  // "column updated_at of relation classes does not exist", since it was
  // apparently never actually exercised before.
  const sets   = fields.map((f, i) => `${f} = $${i + 2}`).join(', ');
  const values = fields.map(f => req.body[f]);
  const { rows } = await query(
    `UPDATE classes SET ${sets} WHERE id = $1 RETURNING *`,
    [req.params.id, ...values]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Class not found' });
  // Derive the school now if it was just cleared or the teacher changed.
  if (rows[0].school_source !== 'manual' && (fields.includes('school_id') || fields.includes('teacher_id'))) {
    await recomputeSchools();
    const { rows: [updated] } = await query('SELECT * FROM classes WHERE id = $1', [req.params.id]);
    return res.json(updated);
  }
  res.json(rows[0]);
});

// DELETE /api/v1/classes/:id
router.delete('/:id', manageClass, async (req, res) => {
  const { rows } = await query('DELETE FROM classes WHERE id = $1 RETURNING id', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Class not found' });
  res.json({ deleted: rows[0].id });
});

// PATCH /api/v1/classes/:id/auto-start  body: { auto_start_lessons }
// Teacher-facing (unlike the general PATCH /:id above, which is
// admin-only) -- toggles whether services/scheduler.js's per-minute
// bell-schedule cron auto-starts a lesson_sessions row for this class when
// its matching bell_schedule_periods window begins. Owning teacher or
// admin only. A teacher manually starting a lesson (POST /:id/lessons,
// whenever that happens to be) always takes precedence -- the cron only
// ever creates a session if this class doesn't already have an active one,
// so an early/late manual start is never overridden or duplicated.
router.patch('/:id/auto-start', requirePermission('my_classes.edit'), async (req, res) => {
  const { auto_start_lessons } = req.body;
  if (typeof auto_start_lessons !== 'boolean') {
    return res.status(400).json({ error: 'auto_start_lessons (boolean) required' });
  }
  const { rows: [cls] } = await query('SELECT teacher_id FROM classes WHERE id = $1', [req.params.id]);
  if (!cls) return res.status(404).json({ error: 'Class not found' });
  if (ownClassesOnly(req) && cls.teacher_id !== req.user.userId) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const { rows } = await query(
    'UPDATE classes SET auto_start_lessons = $1 WHERE id = $2 RETURNING *',
    [auto_start_lessons, req.params.id]
  );
  res.json(rows[0]);
});

// POST /api/v1/classes/:id/members  body: { user_id } or { emails: [...] }
// With emails, answers which were added, already in the class, not students,
// and not in ClassGuard, so one mistyped address doesn't stop the rest.
// Admin-only, like creating a class: class membership is what scopes a
// teacher's monitoring and control of a student, so a teacher must not be
// able to add arbitrary students to their own class (or edit someone
// else's). Rosters normally come from Roster Sync.
router.post('/:id/members', manageClass, async (req, res) => {
  const { user_id, emails } = req.body;
  if (emails !== undefined) return addMembersByEmail(req, res, emails);
  if (!user_id) return res.status(400).json({ error: 'user_id required' });

  await query(
    'INSERT INTO class_members (class_id, student_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
    [req.params.id, user_id]
  );
  await invalidatePolicy(user_id);
  events.emit('policy:updated', { studentId: user_id });
  res.status(201).json({ class_id: req.params.id, user_id });
});

const MAX_EMAILS = 500;

async function addMembersByEmail(req, res, emails) {
  if (!Array.isArray(emails) || !emails.length || emails.some(e => typeof e !== 'string')) {
    return res.status(400).json({ error: 'emails must be a list of email addresses' });
  }
  const wanted = [...new Set(emails.map(e => e.trim().toLowerCase()).filter(Boolean))];
  if (wanted.length > MAX_EMAILS) {
    return res.status(400).json({ error: `Add at most ${MAX_EMAILS} students at a time` });
  }
  const { rows: [cls] } = await query('SELECT 1 FROM classes WHERE id = $1', [req.params.id]);
  if (!cls) return res.status(404).json({ error: 'Class not found' });

  const { rows: found } = await query(
    `SELECT id, LOWER(email) AS email, role FROM users
     WHERE LOWER(email) = ANY($1) AND is_active IS NOT FALSE`,
    [wanted]
  );
  const students = found.filter(u => u.role === 'student');
  const { rows: inserted } = await query(
    `INSERT INTO class_members (class_id, student_id)
     SELECT $1, unnest($2::uuid[])
     ON CONFLICT DO NOTHING RETURNING student_id`,
    [req.params.id, students.map(u => u.id)]
  );
  const added = new Set(inserted.map(r => r.student_id));
  for (const id of added) {
    await invalidatePolicy(id);
    events.emit('policy:updated', { studentId: id });
  }

  const known = new Set(found.map(u => u.email));
  res.status(201).json({
    added:        students.filter(u => added.has(u.id)).map(u => u.email),
    already:      students.filter(u => !added.has(u.id)).map(u => u.email),
    not_students: found.filter(u => u.role !== 'student').map(u => u.email),
    not_found:    wanted.filter(e => !known.has(e)),
  });
}

// DELETE /api/v1/classes/:id/members/:userId
router.delete('/:id/members/:userId', requirePermission('classes.edit'), async (req, res) => {
  await query(
    'DELETE FROM class_members WHERE class_id = $1 AND student_id = $2',
    [req.params.id, req.params.userId]
  );
  await invalidatePolicy(req.params.userId);
  events.emit('policy:updated', { studentId: req.params.userId });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Lesson sessions — teacher controls
// ---------------------------------------------------------------------------

// GET /api/v1/classes/:id/lessons  — past lesson sessions for this class
// (Teacher Live View Phase 4 — "teacher's own history page"). Basic summary
// only: participant/activity/blocked counts come from browser_history's
// lesson_session_id tag (Phase 3) — no new join against teacher_actions/
// chat_threads/lockdown_sessions, which aren't lesson-session-tagged today.
router.get('/:id/lessons', readClass, async (req, res) => {
  const { userId } = req.user;
  const classId = req.params.id;
  const page  = Math.max(parseInt(req.query.page, 10)  || 1, 1);
  const limit = Math.min(parseInt(req.query.limit, 10) || 20, 100);
  const offset = (page - 1) * limit;

  const { rows: cls } = await query('SELECT teacher_id FROM classes WHERE id = $1', [classId]);
  if (!cls[0]) return res.status(404).json({ error: 'Class not found' });
  if (ownClassesOnly(req) && cls[0].teacher_id !== userId) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const [{ rows: lessons }, { rows: countRow }] = await Promise.all([
    query(
      `SELECT ls.*,
              (SELECT COUNT(DISTINCT user_id) FROM browser_history WHERE lesson_session_id = ls.id) AS participant_count,
              (SELECT COUNT(*) FROM browser_history WHERE lesson_session_id = ls.id) AS activity_count,
              (SELECT COUNT(*) FROM browser_history WHERE lesson_session_id = ls.id AND action = 'blocked') AS blocked_count
       FROM lesson_sessions ls
       WHERE ls.class_id = $1
       ORDER BY ls.started_at DESC
       LIMIT $2 OFFSET $3`,
      [classId, limit, offset]
    ),
    query('SELECT COUNT(*) AS total FROM lesson_sessions WHERE class_id = $1', [classId]),
  ]);

  res.json({
    total:   parseInt(countRow[0].total, 10),
    page,
    limit,
    results: lessons,
  });
});

const NO_MAC_APPS = "This filter blocks apps on computers, which your role doesn't allow";
const stored = value => (Array.isArray(value) ? JSON.stringify(value) : value);

// The apps a class's filter blocks. They open again when class ends, or after a
// school day if nobody ends it.
async function changeMacApps(classId, before, after, userId) {
  const { rows } = await query('SELECT student_id FROM class_members WHERE class_id = $1', [classId]);
  const studentIds = rows.map(r => r.student_id);
  for (const app of before) {
    if (!after.some(a => a.id === app.id)) await macControl.unblockApps({ classId, appId: app.id });
  }
  for (const app of studentIds.length ? after : []) {
    await macControl.blockApp({ studentIds, classId, appId: app.id, appName: app.name, minutes: 480, userId });
  }
}

// POST /api/v1/classes/:id/lessons  — start a lesson
router.post('/:id/lessons', requirePermission('my_classes.edit'), async (req, res) => {
  const { userId } = req.user;
  const classId = req.params.id;

  // Verify ownership
  const { rows: cls } = await query('SELECT teacher_id FROM classes WHERE id = $1', [classId]);
  if (!cls[0]) return res.status(404).json({ error: 'Class not found' });
  if (ownClassesOnly(req) && cls[0].teacher_id !== userId) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const fields = await lessonFields(userId, req.body || {});
  if (fields.mac_apps.length && !can(req.user, 'class_control.edit')) return res.status(403).json({ error: NO_MAC_APPS });

  const { lesson, before } = await withTransaction(async (client) => {
    // Close any existing active session for this class
    const { rows: closed } = await client.query(
      `UPDATE lesson_sessions SET is_active = false, ended_at = NOW()
       WHERE class_id = $1 AND is_active = true RETURNING mac_apps`,
      [classId]
    );
    const columns = Object.keys(fields);
    const { rows } = await client.query(
      `INSERT INTO lesson_sessions (class_id, teacher_id, name, is_active, ${columns.join(', ')})
       VALUES ($1, $2, $3, true, ${columns.map((_, i) => `$${i + 4}`).join(', ')})
       RETURNING *`,
      [classId, userId, req.body?.name || null, ...columns.map(c => stored(fields[c]))]
    );
    return { lesson: rows[0], before: closed.flatMap(l => l.mac_apps) };
  });
  await changeMacApps(classId, before, lesson.mac_apps, userId);

  // Bust policy cache so DNS engine picks up the lesson override
  const studentIds = await invalidatePoliciesForClass(classId);
  for (const sid of studentIds) {
    events.emit('policy:updated', { studentId: sid });
  }

  res.status(201).json(lesson);
});

// PATCH /api/v1/classes/:id/lessons/:lessonId  — change the filter mid-lesson
router.patch('/:id/lessons/:lessonId', requirePermission('my_classes.edit'), async (req, res) => {
  const { userId } = req.user;
  const { rows: cls } = await query('SELECT teacher_id FROM classes WHERE id = $1', [req.params.id]);
  if (!cls[0]) return res.status(404).json({ error: 'Class not found' });
  if (ownClassesOnly(req) && cls[0].teacher_id !== userId) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const { rows: [now] } = await query(
    'SELECT * FROM lesson_sessions WHERE id = $1 AND class_id = $2 AND is_active = true', [req.params.lessonId, req.params.id]);
  if (!now) return res.status(404).json({ error: 'Active lesson not found' });
  // A filter or a mode replaces everything that was set. Without either, only
  // what is sent changes.
  const body = req.body || {};
  const fresh = body.filter_id || body.restriction_mode;
  const fields = await lessonFields(userId, fresh ? body : { ...now, ...body, filter_id: null });
  if (!fresh) Object.assign(fields, { filter_id: now.filter_id, filter_name: now.filter_name });
  const adds = fields.mac_apps.filter(a => !now.mac_apps.some(b => b.id === a.id));
  if (adds.length && !can(req.user, 'class_control.edit')) return res.status(403).json({ error: NO_MAC_APPS });
  const columns = Object.keys(fields);
  const { rows } = await query(
    `UPDATE lesson_sessions SET updated_at = NOW(), ${columns.map((c, i) => `${c} = $${i + 2}`).join(', ')}
     WHERE id = $1 RETURNING *`, [now.id, ...columns.map(c => stored(fields[c]))]
  );
  await changeMacApps(req.params.id, now.mac_apps, fields.mac_apps, userId);

  const studentIds = await invalidatePoliciesForClass(req.params.id);
  for (const sid of studentIds) {
    events.emit('policy:updated', { studentId: sid });
  }

  res.json(rows[0]);
});

// DELETE /api/v1/classes/:id/lessons/:lessonId  — end a lesson
router.delete('/:id/lessons/:lessonId', requirePermission('my_classes.edit'), async (req, res) => {
  const { userId } = req.user;
  const { rows: cls } = await query('SELECT teacher_id FROM classes WHERE id = $1', [req.params.id]);
  if (!cls[0]) return res.status(404).json({ error: 'Class not found' });
  if (ownClassesOnly(req) && cls[0].teacher_id !== userId) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const { rows } = await query(
    `UPDATE lesson_sessions
     SET is_active = false, ended_at = NOW()
     WHERE id = $1 AND class_id = $2
     RETURNING *`,
    [req.params.lessonId, req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Lesson not found' });

  const studentIds = await invalidatePoliciesForClass(req.params.id);
  for (const sid of studentIds) {
    events.emit('policy:updated', { studentId: sid });
    // A lock is a deliberate, temporary state for this lesson — don't leave
    // a student locked out of their own browser once the period has ended.
    events.emit('teacher:unlock_request', { studentId: sid, how: 'class_ended', staffId: userId, adminId: req.user.impersonatedBy?.id });
  }
  await macControl.unblockApps({ classId: req.params.id });

  res.json(rows[0]);
});

// POST /api/v1/classes/:id/sync-roster  — stub for Phase 8 Google Classroom sync
router.post('/:id/sync-roster', requirePermission('classes.edit'), async (req, res) => {
  res.status(501).json({ error: 'Google Classroom roster sync — Phase 8' });
});

router.use(answerError);

module.exports = router;
