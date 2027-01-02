// Staff Filter page (services/staffFilter.js). What Chrome itself sends and gets is in
// routes/extension.js and GET /users/me/effective-policy.
const { Router } = require('express');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const staffFilter           = require('../services/staffFilter');

const router = Router();
const may = permission => [authenticate, requirePermission(permission)];
const handle = fn => async (req, res) => {
  try {
    const answer = await fn(req, res);
    if (!res.headersSent) res.json(answer);
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
};

router.get('/', ...may('staff_filter.view'), handle(() => staffFilter.overview()));
// Two addresses, so the record of changes says which it was.
router.post('/turn-on', ...may('staff_filter.edit'), handle(() => staffFilter.saveSettings({ on: true })));
router.post('/turn-off', ...may('staff_filter.edit'), handle(() => staffFilter.saveSettings({ on: false })));
router.put('/categories', ...may('staff_filter.edit'), handle(req => staffFilter.saveSettings({ categories: req.body.categories || [] })));
router.post('/sites', ...may('staff_filter.edit'), handle(req => staffFilter.addSite({ domain: req.body.domain, action: req.body.action, userId: req.user.userId })));
router.delete('/sites/:id', ...may('staff_filter.edit'), handle(req => staffFilter.removeSite(req.params.id)));

// system: 'mac' or 'windows'.
router.get('/school-computer/:system', ...may('staff_filter.view'), handle(async (req, res) => {
  const { name, type, content } = await staffFilter.mark(req.params.system);
  res.attachment(name).type(type).send(content);
}));

router.get('/requests', ...may('staff_unblock.view'), handle(req => staffFilter.requests(req.query)));
router.get('/requests/waiting-count', ...may('staff_unblock.view'), handle(() => staffFilter.waitingCount()));
// Body: { status: approved|denied, duration: 1h|4h|today|7d, message? }
router.patch('/requests/:id', ...may('staff_unblock.edit'), handle(req => staffFilter.answer(req.params.id, { ...req.body, userId: req.user.userId })));
router.delete('/requests/:id/open', ...may('staff_unblock.edit'), handle(req => staffFilter.close(req.params.id)));
router.get('/notices', ...may('staff_unblock.view'), handle(() => staffFilter.emailSettings()));
router.put('/notices', ...may('staff_unblock.edit'), handle(req => staffFilter.setEmails(req.body.emails)));

module.exports = router;
