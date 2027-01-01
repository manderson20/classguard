// Who hears first about the students of each school (services/safetyRecipients.js).
// The district list itself is under /settings/safety-alert-recipients.
const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const recipients = require('../services/safetyRecipients');

const router = Router();
const view = [authenticate, requirePermission('safety_alerts.view')];
const edit = [authenticate, requirePermission('safety_alerts.edit')];

const answer = work => async (req, res, next) => {
  try { res.json(await work(req)); } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
};

router.get('/', ...view, answer(() => recipients.overview()));

router.put('/delay', ...edit, answer(async req => {
  await recipients.setDelay(req.body.minutes);
  return recipients.overview();
}));

router.put('/schools/:id', ...edit, answer(async req => {
  await recipients.setPeople(req.params.id, req.body.people);
  return recipients.overview();
}));

router.post('/schools/:id/test', ...edit, answer(async req => {
  try { return { sentTo: await recipients.sendTest(req.params.id) }; } catch (err) {
    throw err.status ? err : Object.assign(new Error(`The mail server said: ${err.message}`), { status: 502 });
  }
}));

module.exports = router;
