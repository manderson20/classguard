// My Filters. "Scenes" is their older name (services/teacherFilters.js).
const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const filters = require('../services/teacherFilters');

const router = Router();
router.use(authenticate);

// Also for the School Filters page, which has the same editor.
const editor = requirePermission('my_filters.view', 'school_filters.view');
router.get('/options', editor, async (req, res) => res.json(await filters.options()));
router.post('/check', editor, async (req, res) => res.json({ blocked: await filters.schoolBlocked(req.body?.domains) }));

// Each route below limits itself to the person's own filters, those shared with
// them and the school's. Nobody else sees a teacher's filters.
router.use(requirePermission('my_filters', { editPaths: [/\/suggest$/] }));
const me = req => req.user.userId;

router.get('/', async (req, res) => res.json(await filters.visibleTo(me(req))));
router.get('/share-with', async (req, res) => res.json(await filters.shareWith(me(req), req.query.search)));

router.post('/', async (req, res) => {
  const id = await filters.create(me(req), req.body || {});
  res.status(201).json(await filters.oneFor(me(req), id));
});
router.post('/import', async (req, res) => res.status(201).json(await filters.importAll(me(req), req.body?.filters)));
router.post('/:id/copy', async (req, res) => {
  const [added] = await filters.copy(me(req), await filters.oneFor(me(req), req.params.id));
  res.status(201).json(await filters.oneFor(me(req), added.id));
});

router.put('/:id', async (req, res) => {
  await filters.oneFor(me(req), req.params.id, { edit: true });
  await filters.update(req.params.id, req.body || {}, me(req));
  res.json(await filters.oneFor(me(req), req.params.id));
});
router.delete('/:id', async (req, res) => {
  await filters.oneFor(me(req), req.params.id, { own: true });
  await filters.remove(req.params.id);
  res.json({ ok: true });
});

router.get('/:id/shares', async (req, res) => {
  await filters.oneFor(me(req), req.params.id, { own: true });
  res.json(await filters.sharesOf(req.params.id));
});
router.put('/:id/shares', async (req, res) => {
  await filters.oneFor(me(req), req.params.id, { own: true });
  res.json(await filters.setShares(req.params.id, req.body?.shares));
});

// Ask for it to become a school filter, or take that back.
router.post('/:id/suggest', async (req, res) => {
  await filters.oneFor(me(req), req.params.id, { own: true });
  await filters.suggest(req.params.id, true);
  res.json({ ok: true });
});
router.delete('/:id/suggest', async (req, res) => {
  await filters.oneFor(me(req), req.params.id, { own: true });
  await filters.suggest(req.params.id, false);
  res.json({ ok: true });
});

router.use(filters.answerError);

module.exports = router;
