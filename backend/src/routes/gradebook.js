// Scores of ClassPulse lessons. People see the classes they teach; with "All classes"
// every class, and with "Classroom tools for any class" they can grade there too.
const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { requirePermission, ownClassesOnly } = require('../middleware/permissions');
const { can } = require('../services/permissions');
const book = require('../services/gradebook');

const router = Router();
router.use(authenticate);
const see = requirePermission('gradebook.view');
const who = req => ({ userId: req.user.userId, every: !ownClassesOnly(req) });

router.get('/', see, async (req, res) => res.json(await book.classBook(who(req), req.query)));
router.get('/choices', see, async (req, res) => res.json(await book.choices(who(req))));
router.get('/compare', see, async (req, res) => res.json(await book.compare(who(req), req.query)));
router.get('/lessons/:id/sections', see, async (req, res) => res.json(await book.sections({ ...who(req), every: false }, req.params.id)));
router.get('/sessions/:id', see, async (req, res) => {
  const lesson = await book.oneLesson(who(req), req.params.id);
  if (!lesson) return res.status(404).json({ error: 'Lesson not found' });
  res.json(lesson);
});
router.put('/sessions/:id/scores', requirePermission('gradebook.edit'), async (req, res) => {
  const wrong = await book.setScore(who(req), req.params.id, req.body || {});
  if (wrong) return res.status(wrong.status).json({ error: wrong.error });
  res.status(204).end();
});

const withTable = (read) => async (req, res, next) => {
  // Seeing is enough for an export, whatever the method
  const data = await book.table({ userId: req.user.userId, every: can(req.user, 'classes.view') }, read(req));
  if (!data) return res.status(404).json({ error: 'There is nothing to export here yet' });
  req.table = data;
  next();
};
router.get('/export.csv', see, withTable(req => req.query), (req, res) =>
  res.set('Cache-Control', 'no-store').type('text/csv').attachment(`${req.table.name.replace(/[^\p{L}\p{N} ,.()-]/gu, '').slice(0, 120)}.csv`).send(book.csv(req.table)));

router.post('/google-sheet', see, (req, res, next) => (req.user.impersonatedBy
  ? res.status(403).json({ error: "A Google Sheet goes to the teacher's own account, so it can't be made while viewing as them" }) : next()),
withTable(req => req.body || {}), async (req, res) => {
  try {
    res.status(201).json({ url: await book.toGoogle(req.user.email, req.table) });
  } catch (err) {
    const notAllowed = /unauthorized_client|insufficient|access_denied/i.test(`${err.message} ${err.response?.data?.error || ''}`);
    const notSetUp = /not configured/i.test(err.message);
    res.status(502).json({ error: notAllowed || notSetUp
      ? 'Google hasn’t allowed ClassGuard to make sheets yet. An administrator can turn it on under Integrations, Google Workspace, Service Account. Until then, use Spreadsheet File.'
      : `Google didn’t make the sheet: ${err.message}` });
  }
});

module.exports = router;
