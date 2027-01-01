const express  = require('express');
const router   = express.Router();
const crypto   = require('crypto');
const { pool } = require('../db');
const redis    = require('../redis');
const { authenticate }   = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { grantApprovedPenaltyRequest } = require('../services/penaltyGrants');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { siteOf } = require('../services/pictureExceptions');
const { mustStayBlocked, openWithCode } = require('../services/siteAccess');
const unblockNotices = require('../services/unblockNotices');

const adminAuth = [authenticate, requirePermission('unblock_requests')];

// Generates a human-readable 8-char alphanumeric code (no confusable chars 0/O/1/I/L).
function generateCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(8), b => chars[b % chars.length]).join('');
}

// Redis key for active override: classguard:override:{ip}:{domain}
// Set when an override code is successfully verified.
const overrideKey = (ip, domain) => `classguard:override:${ip}:${domain}`;

// ---------------------------------------------------------------------------
// POST /api/v1/override-codes  — admin generates a code
// ---------------------------------------------------------------------------
router.post('/', ...adminAuth, async (req, res) => {
  const { duration_hours = 4, notes, unblock_request_id, target_student_id } = req.body;

  if (!req.body.domain) return res.status(400).json({ error: 'domain is required' });
  let domain;
  try { domain = siteOf(req.body.domain); } catch (err) { return res.status(400).json({ error: err.message }); }

  // CIPA check: refuse to generate codes for CIPA-floor categories
  try {
    if (await mustStayBlocked(domain)) {
      return res.status(403).json({
        error: 'Override codes cannot be generated for CIPA-protected content. ' +
               'This domain must be reviewed and explicitly allowed by IT administration.',
      });
    }
  } catch (err) {
    console.error('[override-codes] CIPA check error:', err);
  }

  const hours   = Math.min(Math.max(parseFloat(duration_hours) || 4, 0.25), 72);
  const expires = new Date(Date.now() + hours * 3_600_000);

  // Retry if code collides (extremely unlikely)
  let code, inserted;
  for (let attempt = 0; attempt < 5; attempt++) {
    code = generateCode();
    try {
      const { rows: [row] } = await pool.query(
        `INSERT INTO override_codes
           (code, domain, generated_by, expires_at, notes, unblock_request_id, target_student_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [code, domain.toLowerCase(), req.user.userId, expires, notes || null,
         unblock_request_id || null, target_student_id || null]
      );
      inserted = row;
      break;
    } catch (err) {
      if (err.code !== '23505') throw err; // re-throw non-duplicate errors
    }
  }

  if (!inserted) return res.status(500).json({ error: 'Failed to generate a unique code' });

  // If linked to an unblock request, mark it approved. For a Penalty Box
  // "Allow site…" request the code alone wouldn't open the site (the penalty
  // block is applied before override codes), so grant it for the
  // restriction the same way a plain Approve does.
  let granted = false;
  if (unblock_request_id) {
    try {
      const { rows: [request] } = await pool.query(
        `UPDATE unblock_requests
           SET status = 'approved', reviewed_by = $1, reviewed_at = NOW(),
               review_note = 'Approved with temporary override code',
               answer_message = 'You''ll get a code to type on the blocked page.'
         WHERE id = $2 AND kind = 'site'
         RETURNING *`,
        [req.user.userId, unblock_request_id]
      );
      granted = await grantApprovedPenaltyRequest(request);
      if (request) unblockNotices.answered(request.id);
    } catch (err) {
      console.error('[override-codes] approving linked request failed:', err.message);
    }
  }

  res.status(201).json({ ...inserted, granted });
});

// The student whose Chrome checked in from this address in the last 3 minutes.
// Later than that, someone else may have the address. Same limit as DNS uses.
async function studentAt(ip) {
  const seen = JSON.parse(await redis.get(`device:${ip}`).catch(() => null) || 'null');
  return seen && Date.now() - seen.at < 3 * 60_000 ? seen.studentId : null;
}

// ---------------------------------------------------------------------------
// POST /api/v1/override-codes/verify  — student submits a code from block page
// Unauthenticated endpoint — the source IP is the identifier for DNS override.
// ---------------------------------------------------------------------------
// Wrong codes only. A whole school may share an address, so that limit is wider.
const wrongCodes = (max, keyGenerator) => rateLimit({
  windowMs: 60_000, max, keyGenerator, skip: (req) => !keyGenerator(req),
  skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
  message: { valid: false, error: 'Too many tries. Wait a minute, then try again.' },
});
router.post('/verify', wrongCodes(10, req => req.claims?.userId), wrongCodes(60, req => !req.claims && ipKeyGenerator(req.ip)), async (req, res) => {
  const { code, domain } = req.body;
  if (!code || !domain) return res.status(400).json({ error: 'code and domain are required' });

  const sourceIp = req.headers['x-real-ip'] || req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress;

  // Chrome says who it is. The block page that DNS shows doesn't.
  let studentId = null;
  try {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) studentId = jwt.verify(authHeader.slice(7), config.jwt.secret).userId || null;
  } catch { /* a code works without signing in */ }

  try {
    studentId ||= await studentAt(sourceIp);
    const typed = String(domain).toLowerCase();
    // A code for example.org also opens www.example.org, never the other way around.
    const { rows: [codeRow] } = await pool.query(
      `SELECT * FROM override_codes
       WHERE code = $1
         AND (LOWER(domain) = $2 OR right($2, length(domain) + 1) = '.' || LOWER(domain))
         AND used_at IS NULL
         AND expires_at > NOW()`,
      [String(code).toUpperCase().trim(), typed]
    );

    if (!codeRow) {
      return res.status(404).json({ valid: false, error: 'Invalid or expired code' });
    }

    // A code for one student needs to know who is asking
    if (codeRow.target_student_id && codeRow.target_student_id !== studentId) {
      return res.status(403).json({ valid: false, error: 'This code is not valid for your account' });
    }

    // Mark as used, unless someone else was faster
    const { rowCount } = await pool.query(
      `UPDATE override_codes
         SET used_at = NOW(), used_by_ip = $1, used_by_student = (SELECT id FROM users WHERE id = $2)
       WHERE id = $3 AND used_at IS NULL`,
      [sourceIp || null, studentId, codeRow.id]
    );
    if (!rowCount) return res.status(404).json({ valid: false, error: 'Invalid or expired code' });

    // Chrome, and DNS on every server, follow the student's policy.
    const host = codeRow.domain.toLowerCase();
    if (studentId) {
      await openWithCode(studentId, {
        host, until: codeRow.expires_at, userId: codeRow.generated_by, requestId: codeRow.unblock_request_id,
      }).catch(err => console.error('[override-codes] opening for the student failed:', err.message));
    }

    // DNS on this server also opens it for the address, for devices where
    // ClassGuard doesn't know the student.
    const ttlSeconds = Math.max(1, Math.floor((new Date(codeRow.expires_at) - Date.now()) / 1000));
    if (sourceIp) {
      await redis.set(overrideKey(sourceIp, host), studentId || '1', 'EX', ttlSeconds);
    }

    res.json({ valid: true, domain: host, expires_at: codeRow.expires_at });
  } catch (err) {
    console.error('[override-codes] verify error:', err);
    res.status(500).json({ valid: false, error: 'Verification failed' });
  }
});

// ---------------------------------------------------------------------------
// GET /api/v1/override-codes  — admin list
// ---------------------------------------------------------------------------
router.get('/', ...adminAuth, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT oc.*,
            u.full_name AS generated_by_name,
            s.full_name AS target_student_name
     FROM override_codes oc
     JOIN users u ON u.id = oc.generated_by
     LEFT JOIN users s ON s.id = oc.target_student_id
     ORDER BY oc.generated_at DESC
     LIMIT 100`
  );
  res.json(rows);
});

module.exports = router;
