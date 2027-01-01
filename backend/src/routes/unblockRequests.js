const express  = require('express');
const router   = express.Router();
const { pool } = require('../db');
const { authenticate, loadUser } = require('../middleware/auth');
const { requirePermission, ownClassesOnly } = require('../middleware/permissions');
const zammad   = require('../services/zammad');
const { grantApprovedPenaltyRequest } = require('../services/penaltyGrants');
const { can } = require('../services/permissions');
const { teachesClass } = require('../services/teacherRoster');
const pictureExceptions = require('../services/pictureExceptions');
const siteAccess = require('../services/siteAccess');
const places = require('../services/places');
const { Allowance } = require('../services/fairUse');
const unblockNotices = require('../services/unblockNotices');

// Authenticated admin middleware
const adminAuth = [authenticate, requirePermission('unblock_requests')];
// Also for a role limited to some schools or OUs. What it opens a site for has to
// be in there as well: a class or a student, never a group, a policy or everyone.
const inPlaces = [authenticate, requirePermission('unblock_requests', { places: true })];
const decideInPlaces = [authenticate, requirePermission('unblock_requests.edit', { places: true })];
const limitOf = (req, permission) => (can(req.user, permission) ? null : places.limitsOf(req.user, permission));

// ---------------------------------------------------------------------------
// POST /api/v1/unblock-requests
// Submit a request to unblock a domain. Accepts both authenticated requests
// (from the extension, with a student JWT) and unauthenticated (from the DNS
// block page, with email + name as identifier).
// kind 'pictures' asks for a site's blurred pictures to be shown instead. That
// needs a signed-in student, or a teacher asking for one of their classes.
// A teacher can also ask for a site to be opened for a class (class_id), or for
// one of its students (for_student_id with class_id).
// ---------------------------------------------------------------------------
// For one person, and for one address when nobody is signed in: the page that DNS
// shows can't say who it is, and a whole school may share an address.
const perPerson  = new Allowance({ burst: 20, perSecond: 1 / 60 });
const perAddress = new Allowance({ burst: 150, perSecond: 0.25 });
const words = (value, most) => (typeof value === 'string' && value.trim().slice(0, most)) || null;

router.post('/', async (req, res) => {
  const { kind = 'site', class_id: classId = null, for_student_id: forStudent = null } = req.body;
  const reason = words(req.body.reason, 2000), requester_name = words(req.body.requester_name, 200), requester_email = words(req.body.requester_email, 254);
  let { domain } = req.body;

  if (typeof domain !== 'string' || !domain || domain.length > 255) {
    return res.status(400).json({ error: 'domain is required' });
  }

  // Try to parse JWT if present (extension requests)
  let studentId = null;
  let claims = null;
  try {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const jwt = require('jsonwebtoken');
      claims = jwt.verify(authHeader.slice(7), process.env.JWT_SECRET);
      studentId = claims.userId || null;
    }
  } catch {}

  // Check who is allowed to submit requests
  const { rows: [settingRow] } = await pool.query(
    `SELECT value FROM settings WHERE key = 'unblock_requests_who'`
  );
  const who = settingRow?.value || 'all';
  if (who === 'off') {
    return res.status(403).json({ error: 'Unblock requests are not enabled' });
  }

  // For staff-only mode, check role
  if (who === 'staff' && studentId) {
    const { rows: [user] } = await pool.query(
      `SELECT role FROM users WHERE id = $1`, [studentId]
    );
    if (!user || user.role === 'student') {
      return res.status(403).json({ error: 'Only staff members can submit unblock requests' });
    }
  }

  const pictures = kind === 'pictures';
  if ((!pictures && kind !== 'site') || (forStudent && (pictures || !classId))) return res.status(400).json({ error: 'Unknown kind of request' });
  if (pictures || classId) {
    if (!studentId) return res.status(401).json({ error: 'Sign in to ask for this' });
    try {
      domain = pictureExceptions.siteOf(domain);
      if (pictures && !String(reason || '').trim()) throw Object.assign(new Error('Say what the pictures are for'), { status: 400 });
      await checkRequester(claims, { method: req.method, classId, forStudent, pictures });
    } catch (err) {
      if (!err.status) throw err;
      return res.status(err.status).json({ error: err.message });
    }
  }

  // For unauthenticated requests, email is required
  if (!studentId && !requester_email) {
    return res.status(400).json({ error: 'requester_email is required for anonymous requests' });
  }

  if (!(studentId ? perPerson.take(studentId) : perAddress.take(req.ip))) {
    return res.status(429).json({ error: 'That\'s a lot of requests in a short time. Wait a few minutes, then try again.' });
  }

  const sourceIp = req.headers['x-real-ip'] || req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress;

  try {
    const { rows: [request] } = await pool.query(
      `INSERT INTO unblock_requests
         (domain, student_id, requester_email, requester_name, reason, source_ip, kind, class_id, for_student_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, domain, status, requested_at`,
      [
        domain.toLowerCase().trim(),
        studentId || null,
        requester_email?.toLowerCase().trim() || null,
        requester_name?.trim() || null,
        reason?.trim() || null,
        sourceIp || null,
        kind,
        classId,
        forStudent,
      ]
    );
    const requesterDisplay = requester_name || requester_email || `user #${studentId}`;
    zammad.createTicketForEvent('unblock_request', {
      title:         `${pictures ? 'Blurred Pictures Request' : 'Unblock Request'} — ${domain} — ${requesterDisplay}`,
      body:          `${pictures ? 'Someone asked for blurred pictures on a site to be shown' : 'A site unblock request was submitted'}.\n\nDomain: ${domain}\nRequester: ${requesterDisplay}\nReason: ${reason?.trim() || 'Not provided'}\nRequest ID: ${request.id}`,
      customerEmail: requester_email || '',
    }).catch(err => console.error('[zammad/unblock-request]', err.message));

    unblockNotices.asked(request.id);
    res.status(201).json(request);
  } catch (err) {
    if (err.code === '23505') { // unique_violation
      return res.status(409).json({ error: 'You already have a pending request for this domain' });
    }
    console.error('[unblock-requests] POST error:', err);
    res.status(500).json({ error: 'Failed to submit request' });
  }
});

// A student asks for themselves. Staff ask for a class they may change.
async function checkRequester(claims, { method, classId, forStudent, pictures }) {
  const user = await loadUser(claims);
  const refuse = (status, message) => { throw Object.assign(new Error(message), { status }); };
  if (!user) refuse(401, 'Account is no longer active');
  if (user.role === 'student') {
    if (classId) refuse(400, 'Only a teacher can ask for a class');
    return;
  }
  const permission = pictures ? 'my_classes.edit' : 'class_unblock.edit';
  if (!can(user, permission)) refuse(403, 'Insufficient permissions');
  const { rows: [cls] } = await pool.query('SELECT 1 FROM classes WHERE id::text = $1', [String(classId)]);
  if (!cls || (ownClassesOnly({ user, method, ownClasses: user.ownClasses.has(permission) }) && !(await teachesClass(user.userId, classId)))) refuse(404, 'Choose one of your classes');
  if (!forStudent) return;
  const { rows } = await pool.query('SELECT 1 FROM class_members WHERE class_id = $1 AND student_id::text = $2', [classId, String(forStudent)]);
  if (!rows[0]) refuse(404, 'That student is not in this class');
}

// ---------------------------------------------------------------------------
// GET /api/v1/unblock-requests  — admin list with optional status filter
// ---------------------------------------------------------------------------
router.get('/', ...inPlaces, async (req, res) => {
  const status = req.query.status;
  const limit  = Math.min(parseInt(req.query.limit) || 50, 200);
  const offset = parseInt(req.query.offset) || 0;
  const where = (values) => `WHERE ${status ? `ur.status = $${values.push(status)}` : 'true'}${places.andReach(req.user, 'unblock_requests.view', 'ur', values, places.requestIn)}`;

  try {
    const values = [limit, offset], counted = [];
    const { rows } = await pool.query(
      `SELECT
         ur.*,
         u.full_name  AS student_name,
         u.email      AS student_email,
         u.google_ou  AS student_ou,
         u.role       AS requester_role,
         r.full_name  AS reviewer_name,
         c.name       AS class_name,
         COALESCE(f.full_name, f.email) AS for_student_name,
         -- Classes a student's request could be approved for
         CASE WHEN ur.class_id IS NULL AND ur.status = 'pending' THEN
           (SELECT json_agg(json_build_object('id', mc.id, 'name', mc.name) ORDER BY mc.name)
            FROM class_members cm JOIN classes mc ON mc.id = cm.class_id
            WHERE cm.student_id = ur.student_id AND mc.is_active) END AS student_classes
       FROM unblock_requests ur
       LEFT JOIN users u ON u.id = ur.student_id
       LEFT JOIN users r ON r.id = ur.reviewed_by
       LEFT JOIN classes c ON c.id = ur.class_id
       LEFT JOIN users f ON f.id = ur.for_student_id
       ${where(values)}
       ORDER BY
         CASE ur.status WHEN 'pending' THEN 0 ELSE 1 END,
         ur.requested_at DESC
       LIMIT $1 OFFSET $2`, values
    );

    const { rows: [{ count }] } = await pool.query(
      `SELECT COUNT(*) FROM unblock_requests ur ${where(counted)}`, counted
    );

    res.json({ requests: rows, total: parseInt(count) });
  } catch (err) {
    console.error('[unblock-requests] GET error:', err);
    res.status(500).json({ error: 'Failed to load requests' });
  }
});

// ---------------------------------------------------------------------------
// GET /api/v1/unblock-requests/pending-count — badge count for nav
// ---------------------------------------------------------------------------
router.get('/pending-count', ...inPlaces, async (req, res) => {
  try {
    const values = [];
    const reach = places.andReach(req.user, 'unblock_requests.view', 'ur', values, places.requestIn);
    const { rows: [{ count }] } = await pool.query(
      `SELECT COUNT(*) FROM unblock_requests ur WHERE ur.status = 'pending'${reach}`, values
    );
    res.json({ count: parseInt(count) });
  } catch {
    res.json({ count: 0 });
  }
});

// Answers Chrome has shown to the person signed in.
router.post('/answers/seen', authenticate, async (req, res) => {
  await unblockNotices.markSeen(req.user.userId, req.body.ids);
  res.json({ ok: true });
});

// Sites that are open now because a request was approved, and closing one early.
const handle = fn => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
};
// Who gets an email about new requests.
router.get('/notices', ...adminAuth, handle(() => unblockNotices.getSettings()));
router.put('/notices', authenticate, requirePermission('unblock_requests.edit'), handle(req => unblockNotices.setEmails(req.body.emails)));

router.get('/open', ...inPlaces, handle(req => siteAccess.list(limitOf(req, 'unblock_requests.view'))));
router.delete('/open/:id', ...decideInPlaces, handle(req => siteAccess.close(req.params.id, { mayWide: can(req.user, 'policies.edit'), within: limitOf(req, 'unblock_requests.edit') })));

// A limited role only opens a site for a class or a student in its places.
async function checkTarget(req, target, id) {
  if (can(req.user, 'unblock_requests.edit')) return;
  const ok = target === 'class' ? await places.coversClass(req.user, id, 'unblock_requests.edit')
    : target === 'student' && await places.covers(req.user, id, 'unblock_requests.edit');
  if (!ok) throw Object.assign(new Error('You can open a site for a class or a student of your schools. For anyone else, ask the district.'), { status: 403 });
}

// Names to choose from, so only for people who can approve.
router.get('/targets', ...decideInPlaces,
  handle(req => pictureExceptions.findTargets({ target: req.query.target, search: req.query.search, within: limitOf(req, 'unblock_requests.edit') })));

// How many students a choice reaches: ?target=policy&ids=…,…
router.get('/reach', ...decideInPlaces, handle(async req => {
  const { target } = req.query, ids = String(req.query.ids || '').split(',').filter(Boolean);
  for (const id of ids.length ? ids : [null]) await checkTarget(req, target, id);
  return siteAccess.reach({ target, ids });
}));

// Policies a request can be approved for, those of whoever asked first.
router.get('/:id/policies', authenticate, requirePermission('unblock_requests.edit'),
  handle(req => siteAccess.policiesFor(req.params.id)));

// ---------------------------------------------------------------------------
// PATCH /api/v1/unblock-requests/:id  — approve or deny
// Approving a blocked site opens it: { target: class|group|student|policy|district,
// target_id (target_ids for policies), duration: 1h|4h|today|7d|forever, reason }.
// review_note and reason are for staff; message is shown to whoever asked.
// ---------------------------------------------------------------------------
router.patch('/:id', ...inPlaces, async (req, res) => {
  const { status, review_note } = req.body;
  if (!['approved', 'denied'].includes(status)) {
    return res.status(400).json({ error: 'status must be approved or denied' });
  }

  const message = unblockNotices.cleanMessage(req.body.message);
  const reply = (answer) => { unblockNotices.answered(req.params.id); res.json(answer); };

  try {
    const values = [req.params.id];
    const reach = places.andReach(req.user, 'unblock_requests.edit', 'ur', values, places.requestIn);
    const { rows: [found] } = await pool.query(`SELECT ur.kind, ur.penalty_box_id FROM unblock_requests ur WHERE ur.id::text = $1${reach}`, values);
    if (!found) return res.status(404).json({ error: 'Request not found' });
    if (found.kind === 'pictures' && status === 'approved') {
      if (!can(req.user, 'picture_exceptions.edit')) {
        return res.status(403).json({ error: 'You need the "Unblurred Pictures" permission (Edit) to approve this' });
      }
      const { target, target_id: targetId, everywhere } = req.body;
      return reply(await pictureExceptions.approve(req.params.id, { target, targetId, everywhere, message, userId: req.user.userId }));
    }
    if (status === 'approved' && !found.penalty_box_id) {
      const { target, target_id: targetId, target_ids: targetIds = targetId, duration, reason } = req.body;
      if (siteAccess.isWide(target) && !can(req.user, 'policies.edit')) return res.status(403).json({ error: siteAccess.WIDE_NEEDS });
      for (const id of [targetIds].flat()) await checkTarget(req, target, id);
      return reply(await siteAccess.approve(req.params.id, { target, targetIds, duration, reason, message, userId: req.user.userId }));
    }

    const { rows: [request] } = await pool.query(
      `UPDATE unblock_requests
         SET status = $1, reviewed_by = $2, reviewed_at = NOW(), review_note = $3, answer_message = $5
       WHERE id = $4 AND status = 'pending'
       RETURNING *`,
      [status, req.user.userId, review_note || null, req.params.id, message]
    );
    if (!request) return res.status(409).json({ error: 'Someone already answered this request' });

    // A Penalty Box "Allow site…" request: approving it lets the student
    // reach that site for the rest of the restriction it was made for (not
    // a later one).
    const granted = status === 'approved' ? await grantApprovedPenaltyRequest(request) : false;
    reply({ ...request, granted });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error('[unblock-requests] PATCH error:', err);
    res.status(500).json({ error: 'Failed to update request' });
  }
});

module.exports = router;
