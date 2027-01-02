// Printing and replacing students' cards, and where they were used. Teachers do it
// for their own classes (class_cards), the office for everyone (student_cards).
const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { can } = require('../services/permissions');
const { teachesClass, teacherOwnsStudent } = require('../services/teacherRoster');
const { publicUrl } = require('../services/publicUrl');
const cards = require('../services/studentCards');

const router = Router();
router.use(authenticate);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const everyone = (req, permission) => can(req.user, permission) || (can(req.user, 'class_cards.edit') && can(req.user, 'any_class.edit'));
const ownClass = (permission) => async (req, res, next) => {
  if (UUID.test(req.params.classId) && (everyone(req, permission) || await teachesClass(req.user.userId, req.params.classId))) return next();
  res.status(404).json({ error: 'Class not found' });
};
const sendPdf = async (res, ids) => res.set('Cache-Control', 'no-store').type('pdf').attachment('student-cards.pdf').send(await cards.pdf(ids));

router.get('/class/:classId', requirePermission('class_cards.edit', 'student_cards.view'), ownClass('student_cards.view'), async (req, res) => {
  res.json({ ends_on: await cards.endsOn(), students: await cards.ofClass(req.params.classId) });
});
// student_ids: only these, else the whole class. Makes the cards that are missing.
router.post('/class/:classId/print', requirePermission('class_cards.edit', 'student_cards.edit'), ownClass('student_cards.edit'), async (req, res) => {
  const only = Array.isArray(req.body?.student_ids) ? req.body.student_ids : null;
  const ids = (await cards.ofClass(req.params.classId)).map(s => s.id).filter(id => !only || only.includes(id));
  await sendPdf(res, ids);
});

router.post('/student/:studentId/replace', requirePermission('class_cards.edit', 'student_cards.edit'), async (req, res) => {
  const { studentId } = req.params;
  const may = UUID.test(studentId) && (everyone(req, 'student_cards.edit') || await teacherOwnsStudent(req.user.userId, studentId));
  if (!may || !await cards.replace(studentId, req.user.userId)) return res.status(404).json({ error: 'Student not found' });
  res.json({ ok: true });
});

router.get('/', requirePermission('student_cards.view'), async (req, res) => res.json(await cards.students(req.query)));
router.post('/print', requirePermission('student_cards.edit'), async (req, res) => {
  const ids = Array.isArray(req.body?.student_ids) ? [...new Set(req.body.student_ids)].filter(id => UUID.test(id)).slice(0, 2000) : [];
  await sendPdf(res, ids);
});
router.get('/uses', requirePermission('student_cards.view'), async (req, res) => res.json(await cards.uses(req.query)));
router.get('/uses.csv', requirePermission('student_cards.view'), async (req, res) =>
  res.type('text/csv').attachment('my-lesson-sign-ins.csv').send(await cards.csv(req.query)));

router.get('/settings', requirePermission('student_cards.view'), async (req, res) => {
  const [ends_on, totals, { url }] = await Promise.all([cards.endsOn(), cards.totals(), publicUrl()]);
  res.json({ ends_on, totals, address: `${url.replace(/\/+$/, '')}/my-lesson` });
});
router.put('/settings', requirePermission('student_cards.edit'), async (req, res) => {
  const error = await cards.setEndsOn(String(req.body?.ends_on || ''), req.user.userId);
  if (error) return res.status(400).json({ error });
  res.json({ ends_on: await cards.endsOn() });
});

module.exports = router;
