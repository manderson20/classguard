// The My Lesson page on students' iPads: signing in with a printed card or with
// Google, and which lesson is open for the student right now.
const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const { query } = require('../db');
const { authenticate } = require('../middleware/auth');
const cards = require('../services/studentCards');
const signIns = require('../services/lessonSignIns');
const { toFinish } = require('../services/classpulseRun');
const { listFor, feedbackFor } = require('../services/lessonNotes');

const router = Router();

// Which iPad it is: the serial number, when the school put it in the icon's
// address, else what the network knows about the address. Only for the report.
async function deviceOf(req) {
  const ip = String(req.ip || '').replace('::ffff:', '');
  const given = typeof req.body?.ipad === 'string' && /^[A-Za-z0-9]{6,40}$/.test(req.body.ipad) ? req.body.ipad.toUpperCase() : null;
  const { rows: [found] } = given
    ? await query('SELECT device_name AS name FROM integration_devices WHERE upper(serial_number) = $1 LIMIT 1', [given])
    : await query(
      `SELECT COALESCE(i.device_name, n.hostname) AS name, i.serial_number AS serial FROM network_clients n
       LEFT JOIN LATERAL (SELECT device_name, serial_number FROM integration_devices WHERE EXISTS (
         SELECT 1 FROM unnest(mac_addresses) m WHERE regexp_replace(lower(m), '[^0-9a-f]', '', 'g') = replace(n.mac::text, ':', '')) LIMIT 1) i ON true
       WHERE host(n.ip_address) = $1 AND n.last_seen > NOW() - INTERVAL '1 hour' ORDER BY n.last_seen DESC LIMIT 1`, [ip]);
  return { name: found?.name || null, serial: given || found?.serial || null, ip };
}

// Only codes that were never a card count. A whole school can share one address,
// and after the summer many will hold up last year's card.
const guesses = rateLimit({
  windowMs: 15 * 60 * 1000, max: 200, standardHeaders: true, legacyHeaders: false,
  skipSuccessfulRequests: true, requestWasSuccessful: (req, res) => res.statusCode !== 404,
  message: { error: 'Too many tries. Wait a few minutes.' },
});
const REFUSED = {
  unknown:  'This is not a ClassGuard card.',
  replaced: 'This card was replaced. Ask your teacher for your new card.',
  ended:    'This card is from last school year. Ask your teacher for a new card.',
  off:      'This account is turned off. Ask your teacher.',
};

router.post('/card', guesses, async (req, res) => {
  const { token, result } = await cards.use(req.body?.code, { shared: req.body?.shared !== false, device: await deviceOf(req) });
  if (token) return res.json({ token });
  res.status(result === 'unknown' ? 404 : 403).json({ error: REFUSED[result], result });
});

// A student who just signed in with Google on their own iPad stays signed in here.
router.post('/stay', authenticate, async (req, res) => {
  const token = req.user.role === 'student' ? await cards.afterGoogle(req.user.userId, await deviceOf(req)) : null;
  if (!token) return res.status(403).json({ error: 'My Lesson is for students.' });
  res.json({ token });
});

router.get('/', authenticate, async (req, res) => {
  const { rows: [me] } = await query(
    `SELECT COALESCE(given_name, split_part(full_name, ' ', 1), email) AS first_name, COALESCE(full_name, email) AS name FROM users WHERE id = $1`, [req.user.userId]);
  // Not while the student is in the Penalty Box, as on other devices.
  const { rows: boxed } = await query(
    'SELECT 1 FROM penalty_box p WHERE p.student_id = $1 AND p.released_at IS NULL AND (p.expires_at IS NULL OR p.expires_at > NOW())', [req.user.userId]);
  if (boxed.length) return res.json({ ...me, lesson: null, to_finish: [], notes: [], feedback: [] });
  const [{ rows: [lesson] }, open, notes, feedback] = await Promise.all([
    query(
      `SELECT s.join_code AS code FROM classpulse_sessions s JOIN class_members m ON m.class_id = s.class_id AND m.student_id = $1
       WHERE s.status = 'active' AND NOT s.is_practice AND s.started_at > NOW() - INTERVAL '12 hours'
         AND (s.due_at IS NULL OR s.lesson_session_id IN (SELECT id FROM lesson_sessions WHERE is_active))
       ORDER BY s.started_at DESC LIMIT 1`, [req.user.userId]),
    toFinish(req.user.userId),
    listFor(req.user.userId),
    feedbackFor(req.user.userId),
  ]);
  res.json({ ...me, lesson: lesson || null, to_finish: open.filter(l => l.code !== lesson?.code), notes, feedback });
});

router.post('/sign-out', authenticate, async (req, res) => {
  if (req.user.lessonSignIn) await signIns.end(req.user.lessonSignIn);
  res.status(204).end();
});

module.exports = router;
