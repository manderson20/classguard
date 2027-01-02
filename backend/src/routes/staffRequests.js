// Unblock Requests > Staff (services/staffFilter.js). Apart from the students' requests,
// with a permission of its own. What Chrome itself sends is in routes/extension.js.
const { Router } = require('express');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const staffFilter           = require('../services/staffFilter');

const router = Router();
const may = permission => [authenticate, requirePermission(permission)];
const handle = fn => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
};

router.get('/', ...may('staff_unblock.view'), handle(req => staffFilter.requests(req.query)));
router.get('/waiting-count', ...may('staff_unblock.view'), handle(() => staffFilter.waitingCount()));
// Body: { status: approved|denied, duration: 1h|4h|today|7d, message? }
router.patch('/:id', ...may('staff_unblock.edit'), handle(req => staffFilter.answer(req.params.id, { ...req.body, userId: req.user.userId })));
router.delete('/:id/open', ...may('staff_unblock.edit'), handle(req => staffFilter.close(req.params.id)));
router.get('/notices', ...may('staff_unblock.view'), handle(() => staffFilter.emailSettings()));
router.put('/notices', ...may('staff_unblock.edit'), handle(req => staffFilter.setEmails(req.body.emails)));

module.exports = router;
