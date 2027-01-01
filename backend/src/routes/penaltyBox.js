const { Router } = require('express');
const { query } = require('../db');
const { authenticate } = require('../middleware/auth');
const { requirePermission, ownClassesOnly } = require('../middleware/permissions');
const { invalidatePolicy } = require('../services/policyResolver');
const { teacherOwnsStudent } = require('../services/teacherRoster');
const { NEVER_LOCKED_ERROR, includesNeverLocked } = require('../services/neverLocked');
const events = require('../events');
const unblockNotices = require('../services/unblockNotices');
const penaltyRequests = require('../services/penaltyRequests');
const { can } = require('../services/permissions');
const places = require('../services/places');

const router = Router();

router.use(authenticate);

const isId = id => typeof id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

// "Allow site…" accepts a domain or a pasted URL; store just the hostname
// (without a leading www., so the grant covers the site's subdomains too —
// DNS and the extension both match subdomains of an allowed domain).
function toHostname(input) {
  const raw = String(input || '').trim().toLowerCase();
  if (!raw) return null;
  let host;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(raw) ? raw : `http://${raw}`).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, '');
  return /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ? host : null;
}

// Teachers may only restrict, release or request sites for students on one
// of their own rosters (same rule as GET below); admins aren't scoped, unless
// their role is limited to some schools or OUs. permission: what this needs.
const notEveryone = (req, permission) => ownClassesOnly(req) || !!req.user.limits?.[permission]?.only;
async function forbidUnlessOwnStudent(req, res, studentId, permission) {
  if (!notEveryone(req, permission)) return false;
  if (await places.covers(req.user, studentId, permission)) return false;
  if (await teacherOwnsStudent(req.user.userId, studentId)) return false;
  res.status(403).json({ error: 'Student is not in your class' });
  return true;
}

// GET /api/v1/penalty-box
// Returns active entries; teachers see their class members only (unless admin+)
router.get('/', requirePermission('penalty_box.view', { places: true }), async (req, res) => {
  const { userId } = req.user;

  let sql = `
    SELECT pb.*, u.full_name AS student_name, u.email AS student_email,
           p.full_name AS placed_by_name,
           (SELECT COALESCE(t.full_name, t.email) FROM penalty_box_requests r JOIN users t ON t.id = r.requested_by
            WHERE r.penalty_box_id = pb.id ORDER BY r.reviewed_at DESC LIMIT 1) AS requested_by_name
    FROM penalty_box pb
    JOIN users u ON u.id = pb.student_id
    LEFT JOIN users p ON p.id = pb.placed_by
    WHERE pb.released_at IS NULL
      AND (pb.expires_at IS NULL OR pb.expires_at > NOW())
  `;
  const values = [];

  if (notEveryone(req, 'penalty_box.view')) {
    const covered = places.personIn(places.limitsOf(req.user, 'penalty_box.view'), 'pb.student_id', values);
    sql += ` AND (${covered} OR EXISTS (
      SELECT 1 FROM class_members cm
      JOIN classes c ON c.id = cm.class_id
      WHERE cm.student_id = pb.student_id AND c.id IN (SELECT class_id FROM class_staff WHERE user_id = $${values.length + 1})
    ))`;
    values.push(userId);
  }

  sql += ' ORDER BY pb.placed_at DESC';
  const { rows } = await query(sql, values);
  res.json(rows);
});

// Teachers ask. Only people with "Put in Penalty Box" place a student directly.
// body: { student_id, reason?, expires_at? (ISO8601 or null for indefinite) }
router.post('/', requirePermission('penalty_box_place.edit', { places: true }), async (req, res) => {
  const { student_id, reason = null, expires_at = null } = req.body;
  if (!student_id) return res.status(400).json({ error: 'student_id required' });
  if (expires_at !== null && Number.isNaN(Date.parse(expires_at))) return res.status(400).json({ error: 'expires_at must be a date and time' });
  if (await forbidUnlessOwnStudent(req, res, student_id, 'penalty_box_place.edit')) return;
  if (await includesNeverLocked([student_id])) return res.status(400).json({ error: NEVER_LOCKED_ERROR });
  res.status(201).json(await penaltyRequests.place({ studentId: student_id, userId: req.user.userId, reason, expiresAt: expires_at }));
});

const handle = fn => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
};

// Requests to put a student in. Teachers see their own, and who may answer
// sees all that are waiting.
router.get('/requests', requirePermission('penalty_box_requests.view', 'penalty_box_ask.edit', { places: true }), handle(async (req, res) =>
  res.json(await penaltyRequests.list({
    userId: req.user.userId, all: can(req.user, 'penalty_box_requests.view'), places: places.limitsOf(req.user, 'penalty_box_requests.view'),
  }))));

router.get('/requests/pending-count', requirePermission('penalty_box_requests.view', { places: true }), handle(async (req, res) =>
  res.json({ count: await penaltyRequests.waiting(req.user) })));

// Who gets an email about new requests.
router.get('/requests/notices', requirePermission('penalty_box_requests.view'), handle(async (req, res) =>
  res.json(await penaltyRequests.getNotices())));
router.put('/requests/notices', requirePermission('penalty_box_requests.edit'), handle(async (req, res) =>
  res.json(await penaltyRequests.setEmails(req.body.emails))));

// body: { student_ids, reason, class_id? }
router.post('/requests', requirePermission('penalty_box_ask.edit'), handle(async (req, res) => {
  const { student_ids: studentIds, class_id: classId = null } = req.body;
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim().slice(0, 1000) : '';
  if (!Array.isArray(studentIds) || !studentIds.length || !studentIds.every(isId) || (classId !== null && !isId(classId))) return res.status(400).json({ error: 'Choose at least one student' });
  if (!reason) return res.status(400).json({ error: 'Give a reason' });
  for (const id of new Set(studentIds)) if (await forbidUnlessOwnStudent(req, res, id)) return;
  res.status(201).json(await penaltyRequests.ask({ studentIds, userId: req.user.userId, classId, reason }));
}));

// body: { status: approved|declined, message? }. The teacher sees the message.
router.patch('/requests/:id', requirePermission('penalty_box_requests.edit', { places: true }), handle(async (req, res) => {
  if (!isId(req.params.id) || !(await places.reaches(req.user, await penaltyRequests.studentOf(req.params.id), 'penalty_box_requests.edit'))) return res.status(404).json({ error: 'Request not found' });
  res.json(await penaltyRequests.answer({ id: req.params.id, status: req.body.status, message: req.body.message, userId: req.user.userId }));
}));

// A teacher takes back their own request.
router.delete('/requests/:id', requirePermission('penalty_box_ask.edit'), handle(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'Request not found' });
  await penaltyRequests.cancel({ id: req.params.id, userId: req.user.userId });
  res.json({ ok: true });
}));

// POST /api/v1/penalty-box/:studentId/allow-request
// Teacher submits a site-access request for a penalty box student to an admin.
// Verifies the student is in the teacher's class and is currently restricted.
router.post('/:studentId/allow-request', requirePermission('penalty_box_ask.edit', 'penalty_box_place.edit', { places: true }), async (req, res) => {
  const { userId } = req.user;
  const { studentId } = req.params;
  const { reason } = req.body;
  const domain = toHostname(req.body.domain);
  if (!domain) return res.status(400).json({ error: 'A valid domain or URL is required' });

  if (await forbidUnlessOwnStudent(req, res, studentId, 'penalty_box_place.edit')) return;

  const { rows: [active] } = await query(
    `SELECT id FROM penalty_box WHERE student_id = $1 AND released_at IS NULL`,
    [studentId]
  );
  if (!active) return res.status(400).json({ error: 'Student is not currently restricted' });

  const { rows: [teacher] } = await query(
    `SELECT full_name, email FROM users WHERE id = $1`, [userId]
  );

  try {
    const { rows: [request] } = await query(
      `INSERT INTO unblock_requests
         (domain, student_id, requester_email, requester_name, reason, source_ip, penalty_box_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id, domain, status, requested_at`,
      [
        domain,
        studentId,
        teacher.email,
        `${teacher.full_name || teacher.email} (on behalf of student)`,
        reason?.trim() || null,
        req.ip || null,
        active.id,
      ]
    );
    unblockNotices.asked(request.id);
    res.status(201).json(request);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'A pending request for this domain already exists' });
    console.error('[penalty-box/allow-request]', err);
    res.status(500).json({ error: 'Failed to submit request' });
  }
});

// DELETE /api/v1/penalty-box/:studentId
// Release a student from the penalty box
router.delete('/:studentId', requirePermission('penalty_box_release.edit', { places: true }), async (req, res) => {
  if (await forbidUnlessOwnStudent(req, res, req.params.studentId, 'penalty_box_release.edit')) return;

  const { rows } = await query(
    `UPDATE penalty_box
     SET released_at = NOW(), released_by = $1
     WHERE student_id = $2
       AND released_at IS NULL
     RETURNING *`,
    [req.user.userId, req.params.studentId]
  );
  if (!rows[0]) return res.status(404).json({ error: 'No active penalty box entry found' });

  await invalidatePolicy(req.params.studentId);
  events.emit('policy:updated', { studentId: req.params.studentId });

  res.json(rows[0]);
});

module.exports = router;
