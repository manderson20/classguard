// One student's browsing history as a file. See services/studentHistory.js.
const { Router } = require('express');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { query } = require('../db');
const { reaches } = require('../services/places');
const { logDeviceView } = require('../services/deviceViewAudit');
const studentHistory = require('../services/studentHistory');

const router = Router();
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const guard = [authenticate, requirePermission('history_export.view', { places: true }), async (req, res, next) => {
  const id = req.params.studentId;
  const { rows: [student] } = UUID.test(id) && await reaches(req.user, id, 'history_export.view')
    ? await query(`SELECT id, full_name, email, grade_level FROM users WHERE id = $1 AND role = 'student'`, [id]) : { rows: [] };
  if (!student) return res.status(404).json({ error: 'Student not found' });
  req.student = student;
  next();
}];
const answer = fn => async (req, res, next) => {
  try { await fn(req, res); } catch (err) { if (!err.status) return next(err); res.status(err.status).json({ error: err.message }); }
};

// How much there is. Query: from and to, both 'YYYY-MM-DD' and included.
router.get('/:studentId', ...guard, answer(async (req, res) => {
  res.json(await studentHistory.summary(req.student.id, await studentHistory.period(req.query)));
}));

// The file. Query: also format, 'pdf' or 'csv'.
router.get('/:studentId/export', ...guard, answer(async (req, res) => {
  const { student } = req, { format } = req.query;
  if (!['pdf', 'csv'].includes(format)) return res.status(400).json({ error: 'format is pdf or csv' });
  const p = await studentHistory.period(req.query);
  const totals = await studentHistory.summary(student.id, p);
  if (format === 'pdf' && !totals.pdf) {
    return res.status(400).json({ error: `A PDF holds up to ${studentHistory.MAX_IN_PDF.toLocaleString('en-US')} pages. Choose fewer days, or download the spreadsheet.` });
  }
  // While someone views ClassHawk as a teacher, it is that person who gets the file.
  const viewerId = req.user.impersonatedBy?.id || req.user.userId;
  const { rows: [viewer] } = await query('SELECT COALESCE(full_name, email) AS name FROM users WHERE id = $1', [viewerId]);
  // Not recorded means no file.
  await logDeviceView({
    viewerId, studentId: student.id, action: 'history_exported',
    detail: { days: `${p.days.from} to ${p.days.to}`, file: format === 'pdf' ? 'PDF' : 'Spreadsheet', pages: totals.pages, blocked: totals.blocked },
  });
  res.attachment(`browsing-history-${student.id}.${format}`);
  if (format === 'pdf') return res.type('application/pdf').send(await studentHistory.pdf(student, p, totals, viewer.name));
  res.type('text/csv');
  // If this breaks off halfway, the connection does too, so the browser shows an
  // error and doesn't save a file with pages missing.
  await pipeline(Readable.from(studentHistory.csv(student, p)), res).catch(err => {
    if (err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('[student-history] export broke off:', err.message);
  });
}));

module.exports = router;
