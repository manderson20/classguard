// Read-only on purpose: see services/lockHistory.js.
const { Router } = require('express');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const lockHistory = require('../services/lockHistory');
const { can } = require('../services/permissions');
const { limitsOf } = require('../services/places');

const router = Router();
// undefined for everyone, or only the students in these places.
const reach = req => (can(req.user, 'lock_history.view') ? undefined : limitsOf(req.user, 'lock_history.view'));
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const view = [authenticate, requirePermission('lock_history.view', { places: true }), (req, res, next) => {
  if (!req.query.student_id || UUID.test(req.query.student_id)) return next();
  res.status(400).json({ error: 'student_id is not valid' });
}];

// Query: student_id, student and staff (part of a name), from, until, page.
router.get('/', ...view, async (req, res) => res.json(await lockHistory.list(req.query, undefined, reach(req))));
router.get('/export.csv', ...view, async (req, res) =>
  res.type('text/csv').attachment('classguard-locks-and-overrides.csv').send(await lockHistory.csv(req.query, reach(req))));

module.exports = router;
