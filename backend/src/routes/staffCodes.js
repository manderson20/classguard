// Staff members' own override codes for Macs, and where they were used.
// Nobody can see someone else's code, or the record would prove nothing.
const { Router } = require('express');
const { query }  = require('../db');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const staffCodes = require('../services/staffCodes');

const router = Router();
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const own = [authenticate, requirePermission('class_control.edit', 'mac_setup_pause.edit'), (req, res, next) => {
  if (!req.user.impersonatedBy) return next();
  res.status(403).json({ error: 'Override codes stay hidden while you view ClassGuard as someone else.' });
}];

router.get('/mine', ...own, async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await staffCodes.mine(req.user.userId));
});

// Makes the first code, or a new one.
router.post('/mine', ...own, async (req, res) => {
  if ((await staffCodes.current(req.user.userId))?.is_on === false) {
    return res.status(403).json({ error: 'Your override code was turned off. Ask an administrator of ClassGuard.' });
  }
  await staffCodes.replace(req.user.userId, req.user.userId);
  res.set('Cache-Control', 'no-store').json(await staffCodes.mine(req.user.userId));
});

router.get('/', authenticate, requirePermission('staff_codes.view'), async (req, res) => {
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.email, u.is_active, c.is_on, c.created_at,
       (SELECT MAX(used_at) FROM mac_override_log l WHERE l.staff_id = u.id) AS last_used_at
     FROM staff_override_codes c JOIN users u ON u.id = c.user_id WHERE c.replaced_at IS NULL
     ORDER BY COALESCE(u.full_name, u.email)`
  );
  res.json(rows);
});

// Every code typed on a Mac, right or wrong, newest first.
router.get('/log', authenticate, requirePermission('staff_codes.view'), async (req, res) => {
  const { rows } = await query(
    `SELECT l.id, l.used_at, l.received_at, l.screen, l.ok, l.serial_number, d.computer_name,
       COALESCE(s.full_name, s.email) AS staff, COALESCE(k.full_name, k.email) AS student
     FROM mac_override_log l
     LEFT JOIN mac_app_devices d USING (serial_number)
     LEFT JOIN users s ON s.id = l.staff_id
     LEFT JOIN users k ON k.id = l.student_id
     ORDER BY l.used_at DESC LIMIT 200`
  );
  res.json(rows);
});

// The new code is only shown to its owner.
const person = async (req, res, next) => {
  if (UUID.test(req.params.userId) && await staffCodes.current(req.params.userId)) return next();
  res.status(404).json({ error: 'This person has no override code' });
};
router.post('/:userId/replace', authenticate, requirePermission('staff_codes.edit'), person, async (req, res) => {
  await staffCodes.replace(req.params.userId, req.user.userId);
  res.json({ ok: true });
});

router.patch('/:userId', authenticate, requirePermission('staff_codes.edit'), person, async (req, res) => {
  if (typeof req.body?.is_on !== 'boolean') return res.status(400).json({ error: 'is_on must be true or false' });
  await staffCodes.setOn(req.params.userId, req.body.is_on, req.user.userId);
  res.json({ ok: true });
});

module.exports = router;
