const { Router } = require('express');
const { query, withTransaction } = require('../db');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { invalidatePolicy, invalidatePoliciesForClass } = require('../services/policyResolver');
const { screenLockKey } = require('../services/screenLock');
const macControl = require('../services/macControl');
const { adopt, endForClass } = require('../services/classpulseClass');
const { bells } = require('../services/classSchedule');
const { lessonFields, answerError, fail } = require('../services/teacherFilters');
const { recompute: recomputeSchools } = require('../services/schools');
const { teachesClass } = require('../services/teacherRoster');
const { waysOf, reachesClass, mayActIn, mayActPast } = require('../services/classReach');
const { refreshCombined } = require('../services/rosterSync');
const pages = require('../services/classPages');
const liveClass = require('../services/liveClass');
const googleClassroom = require('../services/googleClassroom');
const redis = require('../redis');
const events = require('../events');

const router = Router();

router.use(authenticate);
// Teaching a class (its page and lessons) comes with My Classes, limited to
// the person's own classes unless they can see or act on every class.
// Managing classes themselves (create, rename, delete, members) is 'classes'.
const readClass   = requirePermission('my_classes.view', 'classes.view', { places: true });
const manageClass = requirePermission('classes');

const coTeach     = requirePermission('co_teachers.edit');
const importClass = requirePermission('classroom_import.edit');

// The class, or an error if it doesn't exist or isn't theirs. Co-teachers count
// as its teachers. What changes the class itself (mainOnly) is left to its
// teacher and to people who may act on every class, or on those of its school.
async function theirClass(req, { mainOnly = false, id = req.params.id } = {}) {
  const { rows: [cls] } = pages.UUID.test(id) ? await query('SELECT * FROM classes WHERE id = $1', [id]) : { rows: [] };
  if (!cls) throw fail(404, 'Class not found');
  if (cls.teacher_id === req.user.userId || await reachesClass(req, cls.id)) return cls;
  if (!(await teachesClass(req.user.userId, cls.id))) throw fail(403, 'You can\'t open this class. It isn\'t one of your classes or schools.');
  if (mainOnly) throw fail(403, 'Only the main teacher of this class can change that');
  return cls;
}

async function policiesChanged(classId) {
  const studentIds = await invalidatePoliciesForClass(classId);
  for (const sid of studentIds) events.emit('policy:updated', { studentId: sid });
  return studentIds;
}

// GET /api/v1/classes?own=1&archived=1
// own: only the classes they teach, for someone who can see every class.
router.get('/', readClass, async (req, res) => {
  res.json(await pages.list({
    user: req.user, ways: req.query.own === '1' ? [] : waysOf(req), archived: req.query.archived === '1',
  }));
});

// GET /api/v1/classes/students?search=  students in their classes
router.get('/students', readClass, async (req, res) => {
  res.json(await pages.findStudents({ userId: req.user.userId, ways: waysOf(req), search: req.query.search }));
});

// GET /api/v1/classes/google-courses, POST { course_ids } to import some
// Only the courses they teach in Google Classroom themselves.
const fromGoogle = run => run.catch((err) => {
  if (err.expose) throw err;
  console.error('[classes] Google Classroom:', err.message);
  throw fail(502, `Google Classroom didn't answer: ${err.message}`);
});

router.get('/google-courses', importClass, async (req, res) => {
  const courses = await fromGoogle(googleClassroom.coursesOf(req.user.email));
  res.json(courses.map(c => ({ id: c.id, name: c.name, section: c.section || null, class_id: c.class_id }))
    .sort((a, b) => a.name.localeCompare(b.name)));
});

router.post('/google-courses', importClass, async (req, res) => {
  const ids = req.body?.course_ids;
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string')) return res.status(400).json({ error: 'Choose at least one class' });
  const imported = await fromGoogle(googleClassroom.importCourses(req.user, ids));
  await recomputeSchools();
  for (const c of imported) await policiesChanged(c.id);
  res.status(201).json(imported);
});

// GET /api/v1/classes/:id
router.get('/:id', readClass, async (req, res) => {
  await theirClass(req);
  const { rows } = await query(
    `SELECT c.*, u.full_name AS teacher_name, s.name AS school_name
     FROM classes c
     LEFT JOIN users u ON u.id = c.teacher_id
     LEFT JOIN schools s ON s.id = c.school_id AND s.is_active
     WHERE c.id = $1`,
    [req.params.id]
  );
  const { rows: activeLesson } = await query(
    `SELECT * FROM lesson_sessions WHERE class_id = $1 AND is_active = true LIMIT 1`,
    [req.params.id]
  );
  const focusActive = activeLesson[0] && activeLesson[0].restriction_mode === 'focus';

  // policy_mode mirrors resolvePolicy()'s precedence for what the class
  // pages show: a Penalty Box restriction outranks this class's Focus
  // session. (Lockdown tests are shown separately on the cards.)
  const { rows: memberRows } = await query(
    `SELECT u.id, u.full_name, u.given_name, u.email, u.google_ou, u.photo_url, d.device_type,
            EXISTS (
              SELECT 1 FROM penalty_box pb
              WHERE pb.student_id = u.id AND pb.released_at IS NULL
                AND (pb.expires_at IS NULL OR pb.expires_at > NOW())
            ) AS restricted,
            EXISTS (SELECT 1 FROM penalty_box_requests pr WHERE pr.student_id = u.id AND pr.status = 'pending') AS penalty_requested
     FROM class_members cm
     JOIN users u ON u.id = cm.student_id
     ${pages.LAST_DEVICE}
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

  const [mayTeach, times, teachers, groups, { rows: combined }] = await Promise.all([
    mayActPast(req.user, req.params.id, 'my_classes.edit'),
    bells([req.params.id]), pages.teachers(req.params.id), pages.groups(req.params.id),
    query('SELECT id, name, period FROM classes WHERE merged_into = $1 ORDER BY LOWER(name), period', [req.params.id]),
  ]);
  res.json({
    ...rows[0], ...times.get(req.params.id), members, teachers, groups, combined, active_lesson: activeLesson[0] || null,
    // Changing the class itself is for its main teacher and people with every class.
    is_main: rows[0].teacher_id === req.user.userId || mayTeach,
    // Someone who can see every class may not be allowed to teach them all.
    may_teach: mayTeach || teachers.some(t => t.id === req.user.userId),
  });
});

// GET /api/v1/classes/:id/check-site?site=  would it open for these students?
router.get('/:id/check-site', readClass, async (req, res) => {
  const cls = await theirClass(req);
  res.json(await pages.checkSite(cls.id, req.query.site));
});

// Co-teachers see and do what the teacher does, apart from changing the class.
router.get('/:id/teacher-search', coTeach, async (req, res) => {
  const cls = await theirClass(req, { mainOnly: true });
  res.json(await pages.findTeachers(cls.id, req.query.search));
});
const logStaffChange = (req, classId, action, userId) => query(
  'INSERT INTO teacher_actions (teacher_id, class_id, action_type, detail) VALUES ($1, $2, $3, $4)',
  [req.user.userId, classId, action, JSON.stringify({ user_id: userId })]);
router.post('/:id/teachers', coTeach, async (req, res) => {
  const cls = await theirClass(req, { mainOnly: true });
  const now = await pages.addTeacher(cls.id, req.body?.user_id, req.user.userId);
  await logStaffChange(req, cls.id, 'co_teacher_add', req.body.user_id);
  res.status(201).json(now);
});
// A co-teacher can also take themselves off.
router.delete('/:id/teachers/:userId', coTeach, async (req, res) => {
  const cls = await theirClass(req, { mainOnly: req.params.userId !== req.user.userId });
  const now = await pages.removeTeacher(cls.id, req.params.userId);
  await logStaffChange(req, cls.id, 'co_teacher_remove', req.params.userId);
  res.json(now);
});

// Student groups, shared by everyone who teaches the class
router.post('/:id/groups', requirePermission('my_classes.edit'), async (req, res) => {
  const cls = await theirClass(req);
  res.status(201).json(await pages.saveGroup(cls.id, null, req.body));
});
router.put('/:id/groups/:groupId', requirePermission('my_classes.edit'), async (req, res) => {
  const cls = await theirClass(req);
  res.json(await pages.saveGroup(cls.id, req.params.groupId, req.body));
});
router.delete('/:id/groups/:groupId', requirePermission('my_classes.edit'), async (req, res) => {
  const cls = await theirClass(req);
  res.json(await pages.removeGroup(cls.id, req.params.groupId));
});

// PATCH /api/v1/classes/:id/archive  { archived }
// An archived class leaves My Classes and doesn't start by itself. Its history
// stays, and it can come back.
router.patch('/:id/archive', requirePermission('my_classes.edit'), async (req, res) => {
  const cls = await theirClass(req, { mainOnly: true });
  if (typeof req.body?.archived !== 'boolean') return res.status(400).json({ error: 'archived (true or false) required' });
  if (cls.merged_into) return res.status(409).json({ error: 'This class is combined with another. Separate it there first.' });
  if (req.body.archived) await endLessons(req, cls.id);
  await query('UPDATE classes SET archived_at = CASE WHEN $2 THEN COALESCE(archived_at, NOW()) END WHERE id = $1', [cls.id, req.body.archived]);
  res.json({ id: cls.id, archived: req.body.archived });
});

// POST /api/v1/classes/:id/combine  { class_id }
// The other class is archived, and its students join this one for as long as
// the two are combined. DELETE takes them apart again.
router.post('/:id/combine', requirePermission('my_classes.edit'), async (req, res) => {
  const cls   = await theirClass(req, { mainOnly: true });
  const other = await theirClass(req, { mainOnly: true, id: req.body?.class_id });
  if (other.id === cls.id) return res.status(400).json({ error: 'Choose another class' });
  if (cls.merged_into || cls.archived_at || other.merged_into || other.archived_at) return res.status(409).json({ error: 'Archived and combined classes can\'t be combined' });
  await endLessons(req, other.id);
  await withTransaction(async (client) => {
    // Classes that were already combined with the other one come along.
    await client.query('UPDATE classes SET merged_into = $1 WHERE merged_into = $2 OR id = $2', [cls.id, other.id]);
    await client.query('UPDATE classes SET archived_at = NOW() WHERE id = $1', [other.id]);
  });
  await refreshCombined();
  res.json({ ok: true });
});
router.delete('/:id/combine/:otherId', requirePermission('my_classes.edit'), async (req, res) => {
  const cls = await theirClass(req, { mainOnly: true });
  const { rowCount } = await query(
    'UPDATE classes SET merged_into = NULL, archived_at = NULL WHERE id::text = $1 AND merged_into = $2', [req.params.otherId, cls.id]);
  if (!rowCount) return res.status(404).json({ error: 'Those classes aren\'t combined' });
  await refreshCombined();
  res.json({ ok: true });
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
  await theirClass(req);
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
  const classId = req.params.id;
  const page  = Math.max(parseInt(req.query.page, 10)  || 1, 1);
  const limit = Math.min(parseInt(req.query.limit, 10) || 20, 100);
  const offset = (page - 1) * limit;

  await theirClass(req);

  const [{ rows: lessons }, { rows: countRow }] = await Promise.all([
    query(
      `SELECT ls.*
       FROM lesson_sessions ls
       WHERE ls.class_id = $1
       ORDER BY ls.started_at DESC
       LIMIT $2 OFFSET $3`,
      [classId, limit, offset]
    ),
    query('SELECT COUNT(*) AS total FROM lesson_sessions WHERE class_id = $1', [classId]),
  ]);
  // Only the days of these lessons, because reading years of history takes seconds.
  const { rows: counts } = lessons.length ? await query(
    `SELECT lesson_session_id AS id, COUNT(DISTINCT user_id) AS participant_count, COUNT(*) AS activity_count,
            COUNT(*) FILTER (WHERE action = 'blocked') AS blocked_count
       FROM browser_history
      WHERE lesson_session_id = ANY($1) AND visited_at > $2 AND visited_at < $3
      GROUP BY 1`,
    [lessons.map(l => l.id), new Date(Math.min(...lessons.map(l => l.started_at)) - 3600_000),
      new Date(Math.max(...lessons.map(l => l.ended_at || Date.now())) + 3600_000)]) : { rows: [] };
  const byId = new Map(counts.map(c => [c.id, c]));

  res.json({
    total:   parseInt(countRow[0].total, 10),
    page,
    limit,
    results: lessons.map(l => ({ participant_count: '0', activity_count: '0', blocked_count: '0', ...l, ...byId.get(l.id) })),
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

  const cls = await theirClass(req);
  if (cls.archived_at) return res.status(409).json({ error: 'This class is archived. Bring it back first.' });

  const fields = await lessonFields(userId, req.body || {});
  fields.ends_at = await pages.endsAt(classId, req.body?.ends);
  if (fields.mac_apps.length && !(await mayActIn(req.user, classId, 'class_control.edit'))) return res.status(403).json({ error: NO_MAC_APPS });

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
    // What the card on My Classes offers next time.
    await client.query('UPDATE classes SET start_filter_id = $2, start_ends = $3 WHERE id = $1',
      [classId, fields.filter_id, String(req.body?.ends ?? 'open')]);
    return { lesson: rows[0], before: closed.flatMap(l => l.mac_apps) };
  });
  await changeMacApps(classId, before, lesson.mac_apps, userId);
  await adopt(classId, lesson.id);

  await policiesChanged(classId);

  res.status(201).json(lesson);
});

// PATCH /api/v1/classes/:id/lessons/:lessonId  — change the filter mid-lesson
router.patch('/:id/lessons/:lessonId', requirePermission('my_classes.edit'), async (req, res) => {
  const { userId } = req.user;
  await theirClass(req);

  const { rows: [now] } = await query(
    'SELECT * FROM lesson_sessions WHERE id = $1 AND class_id = $2 AND is_active = true', [req.params.lessonId, req.params.id]);
  if (!now) return res.status(404).json({ error: 'Active lesson not found' });
  // A filter or a mode replaces everything that was set. Without either, only
  // what is sent changes.
  const { ends, ...body } = req.body || {};
  const fresh = body.filter_id || body.restriction_mode;
  const endsAt = ends === undefined ? now.ends_at : await pages.endsAt(req.params.id, ends);
  // Only the time it ends: nothing changes for the students.
  if (ends !== undefined && !Object.keys(body).length) {
    const { rows } = await query('UPDATE lesson_sessions SET ends_at = $2, updated_at = NOW() WHERE id = $1 RETURNING *', [now.id, endsAt]);
    return res.json(rows[0]);
  }
  const fields = await lessonFields(userId, fresh ? body : { ...now, ...body, filter_id: null });
  if (!fresh) Object.assign(fields, { filter_id: now.filter_id, filter_name: now.filter_name });
  // A new filter for the class is for everyone, also for who had another one.
  else await query('DELETE FROM lesson_student_filters WHERE lesson_id = $1', [now.id]);
  fields.ends_at = endsAt;
  const adds = fields.mac_apps.filter(a => !now.mac_apps.some(b => b.id === a.id));
  if (adds.length && !(await mayActIn(req.user, req.params.id, 'class_control.edit'))) return res.status(403).json({ error: NO_MAC_APPS });
  const columns = Object.keys(fields);
  const { rows } = await query(
    `UPDATE lesson_sessions SET updated_at = NOW(), ${columns.map((c, i) => `${c} = $${i + 2}`).join(', ')}
     WHERE id = $1 RETURNING *`, [now.id, ...columns.map(c => stored(fields[c]))]
  );
  await changeMacApps(req.params.id, now.mac_apps, fields.mac_apps, userId);

  await policiesChanged(req.params.id);

  res.json(rows[0]);
});

// --- The live class page (services/liveClass.js) ---
const teachClass = requirePermission('my_classes.edit');
router.get('/:id/live', readClass, async (req, res) => {
  const cls = await theirClass(req);
  res.json(await liveClass.snapshot(cls.id));
});
// { student_chat?, off_task_alerts? }, kept for the next time too.
router.patch('/:id/live', teachClass, async (req, res) => {
  const cls = await theirClass(req);
  const { student_chat: chat = null, off_task_alerts: alerts = null } = req.body || {};
  if ([chat, alerts].some(v => v !== null && typeof v !== 'boolean')) throw fail(400, 'student_chat and off_task_alerts are true or false');
  if (chat !== null && !(await mayActIn(req.user, cls.id, 'class_chat.edit'))) throw fail(403, 'You need the "Class Chat" permission for this');
  const { rows } = await query(
    `UPDATE classes SET student_chat = COALESCE($2, student_chat), off_task_alerts = COALESCE($3, off_task_alerts)
     WHERE id = $1 RETURNING student_chat, off_task_alerts`, [cls.id, chat, alerts]);
  res.json(rows[0]);
});
router.get('/:id/timelines', requirePermission('class_activity.view', 'browser_history.view', { places: true }), async (req, res) => {
  const cls = await theirClass(req);
  res.json(await liveClass.timelines(cls.id));
});
// { student_ids, filter_id | restriction_mode with its list | reset: true }
router.put('/:id/student-filters', teachClass, async (req, res) => {
  const cls = await theirClass(req);
  await liveClass.setStudentFilter(req.user.userId, cls.id, req.body || {});
  res.json(await liveClass.snapshot(cls.id));
});
router.post('/:id/allowed-sites', teachClass, async (req, res) => {
  const cls = await theirClass(req);
  res.json(await liveClass.allowSite(cls.id, req.body || {}));
});
router.delete('/:id/raised-hands/:studentId', teachClass, async (req, res) => {
  const cls = await theirClass(req);
  const { rows } = await query('SELECT 1 FROM class_members WHERE class_id = $1 AND student_id::text = $2', [cls.id, req.params.studentId]);
  if (!rows[0]) throw fail(404, 'Student not found');
  await liveClass.lowerHand(req.params.studentId);
  res.json({ ok: true });
});

// Everything a class changed for its students goes back.
async function afterClass(req, classId) {
  for (const sid of await policiesChanged(classId)) {
    // A lock is a deliberate, temporary state for this lesson — don't leave
    // a student locked out of their own browser once the period has ended.
    events.emit('teacher:unlock_request', { studentId: sid, how: 'class_ended', staffId: req.user.userId, adminId: req.user.impersonatedBy?.id });
  }
  await macControl.unblockApps({ classId });
  await endForClass(classId, { classOver: true, staffId: req.user.userId, adminId: req.user.impersonatedBy?.id });
}

async function endLessons(req, classId) {
  const { rowCount } = await query('UPDATE lesson_sessions SET is_active = false, ended_at = NOW() WHERE class_id = $1 AND is_active', [classId]);
  if (rowCount) await afterClass(req, classId);
}

// DELETE /api/v1/classes/:id/lessons/:lessonId  — end a lesson
router.delete('/:id/lessons/:lessonId', requirePermission('my_classes.edit'), async (req, res) => {
  await theirClass(req);

  const { rows } = await query(
    `UPDATE lesson_sessions
     SET is_active = false, ended_at = NOW()
     WHERE id = $1 AND class_id = $2
     RETURNING *`,
    [req.params.lessonId, req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Lesson not found' });

  await afterClass(req, req.params.id);
  res.json(rows[0]);
});

// POST /api/v1/classes/:id/sync-roster  — stub for Phase 8 Google Classroom sync
router.post('/:id/sync-roster', requirePermission('classes.edit'), async (req, res) => {
  res.status(501).json({ error: 'Google Classroom roster sync — Phase 8' });
});

router.use(answerError);

module.exports = router;
