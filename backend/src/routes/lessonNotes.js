// Slides of a ClassPulse lesson after it was taught: the teacher shares them as notes,
// and students of that class look back at them.
const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { requirePermission, ownClassesOnly } = require('../middleware/permissions');
const { can } = require('../services/permissions');
const notes = require('../services/lessonNotes');

const router = Router();
router.use(authenticate);
const NOT_FOUND = { error: 'These notes aren’t shared any more' };

const staff = async (req, res, next) => {
  req.lesson = await notes.forStaff({ userId: req.user.userId, every: !ownClassesOnly(req) }, req.params.id);
  if (!req.lesson) return res.status(404).json({ error: 'Lesson not found' });
  next();
};
router.get('/:id/setup', requirePermission('lessons.view'), staff, async (req, res) => res.json(await notes.setup(req.lesson)));
router.put('/:id', requirePermission('lessons.edit'), staff, async (req, res) => {
  const error = await notes.share(req.lesson, req.body || {}, req.user.userId);
  if (error) return res.status(400).json({ error });
  res.status(204).end();
});
router.delete('/:id', requirePermission('lessons.edit'), staff, async (req, res) => { await notes.stop(req.lesson.id); res.status(204).end(); });

// Students: what is shared with them. Staff who may open the lesson see every picture of it.
const student = async (req, res, next) => {
  req.lesson = await notes.forStudent(req.user.userId, req.params.id);
  if (!req.lesson) return res.status(404).json(NOT_FOUND);
  next();
};
router.get('/:id', student, async (req, res) => res.json(await notes.read(req.lesson)));
router.get('/:id/pdf', student, async (req, res) => {
  const { name, file } = await notes.pdf(req.lesson);
  res.set('Cache-Control', 'no-store').type('pdf').attachment(`${name.replace(/[^\p{L}\p{N} ,.()-]/gu, '').slice(0, 100) || 'Notes'}.pdf`).send(file);
});
router.get('/:id/slide/:pageId', async (req, res) => {
  const mine = can(req.user, 'lessons.view') && await notes.forStaff({ userId: req.user.userId, every: !ownClassesOnly(req) }, req.params.id);
  const lesson = mine || await notes.forStudent(req.user.userId, req.params.id);
  const file = lesson && await notes.picture(lesson, req.params.pageId, { shared: !mine });
  if (!file) return res.status(404).json({ error: 'No picture for this slide' });
  res.sendFile(file, { headers: { 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } });
});

module.exports = router;
