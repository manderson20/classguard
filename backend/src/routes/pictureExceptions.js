// Unblurred Pictures page: who sees pictures the image check would blur.
const express = require('express');
const { query } = require('../db');
const { authenticate } = require('../middleware/auth');
const { requirePermission, ownClassesOnly } = require('../middleware/permissions');
const exceptions = require('../services/pictureExceptions');
const { teachesClass } = require('../services/teacherRoster');

const router = express.Router();
const auth   = [authenticate, requirePermission('picture_exceptions')];

const handle = fn => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
};

router.get('/', ...auth, handle(() => exceptions.list()));

// Names to choose from, so only for people who can add one.
router.get('/targets', authenticate, requirePermission('picture_exceptions.edit'),
  handle(req => exceptions.findTargets({ target: req.query.target, search: req.query.search })));

// A teacher's own class: what is unblurred, and what they asked for.
router.get('/class/:id', authenticate, requirePermission('my_classes.view', 'classes.view'), handle(async (req) => {
  const { rows: [cls] } = await query('SELECT 1 FROM classes WHERE id::text = $1', [req.params.id]);
  if (!cls || (ownClassesOnly(req) && !(await teachesClass(req.user.userId, req.params.id)))) {
    throw Object.assign(new Error('Class not found'), { status: 404 });
  }
  return exceptions.forClass(req.params.id);
}));

router.post('/', ...auth, handle((req) => {
  const { target, target_id: targetId, site = '', reason, everywhere } = req.body || {};
  return exceptions.add({ target, targetId, site: everywhere === true ? null : site, reason, userId: req.user.userId });
}));

router.delete('/:id', ...auth, handle(req => exceptions.remove(req.params.id)));

module.exports = router;
