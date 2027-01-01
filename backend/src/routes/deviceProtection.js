const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { overview } = require('../services/deviceProtection');

// Student devices ClassGuard isn't working on: ?idle_days=14
router.get('/', authenticate, requirePermission('device_protection.view'), async (req, res) => {
  res.json(await overview({ idleDays: req.query.idle_days }));
});

module.exports = router;
