// Filters every teacher can use, and the ones teachers suggested for that.
const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const filters = require('../services/teacherFilters');

const router = Router();
router.use(authenticate, requirePermission('school_filters', { editPaths: [/./] }));

async function schoolFilter(req) {
  const found = await filters.oneFor(req.user.userId, req.params.id);
  if (found.scope !== 'school') throw filters.fail(404, 'Filter not found');
  return found;
}

router.get('/', async (req, res) => {
  const [all, suggested] = await Promise.all([filters.visibleTo(req.user.userId), filters.suggestions()]);
  res.json({ filters: all.filter(f => f.scope === 'school'), suggested });
});
router.post('/', async (req, res) => res.status(201).json({ id: await filters.create(null, req.body || {}) }));
router.put('/:id', async (req, res) => {
  await schoolFilter(req);
  await filters.update(req.params.id, req.body || {}, null);
  res.json({ ok: true });
});
router.delete('/:id', async (req, res) => {
  await schoolFilter(req);
  await filters.remove(req.params.id);
  res.json({ ok: true });
});
router.post('/suggestions/:id', async (req, res) => {
  if (typeof req.body?.accept !== 'boolean') return res.status(400).json({ error: 'accept must be true or false' });
  res.json({ ok: true, added: await filters.answerSuggestion(req.params.id, req.body.accept) });
});

router.use(filters.answerError);

module.exports = router;
