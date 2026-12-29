// Site Review page: sites the automatic check blocked or wasn't sure about.
const express = require('express');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { can }               = require('../services/permissions');
const siteReview            = require('../services/siteReview');

const router = express.Router();
const auth   = [authenticate, requirePermission('site_reviews')];

// Bad input answers with a message for the person; the rest is a 500.
const handle = fn => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
};

// Who opened a site, and the picture, need the Screenshots permission too.
router.get('/', ...auth, handle(req => siteReview.list({
  status: req.query.status, page: req.query.page, withStudents: can(req.user, 'screenshots.view'),
})));

router.get('/pending-count', ...auth, handle(async () => ({ count: await siteReview.pendingCount() })));

router.get('/options', ...auth, handle(async () => ({
  settings: await siteReview.getSettings(), categories: await siteReview.blockCategories(),
})));

router.put('/settings', ...auth, handle(req => siteReview.saveSettings(req.body || {})));

router.patch('/:id', ...auth, handle((req) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw Object.assign(new Error('Not found'), { status: 404 });
  return siteReview.review(req.params.id, { ...req.body, userId: req.user.userId });
}));

module.exports = router;
