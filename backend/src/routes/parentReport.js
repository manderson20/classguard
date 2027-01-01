// On-demand parent report (screen time + flagged safety events, see
// services/parentReport.js for exactly what's included/excluded). Staff
// generates it; there's no parent-facing portal or login by design --
// that data is meant to flow through the district's SIS instead.
const { Router } = require('express');
const { authenticate }   = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { can } = require('../services/permissions');
const { teacherOwnsStudent } = require('../services/teacherRoster');
const { covers } = require('../services/places');
const { generateParentReport } = require('../services/parentReport');
const { dayEdge } = require('../services/schoolTime');
const { query } = require('../db');

const router = Router();

router.get('/:studentId', authenticate, requirePermission('reports.view', 'class_reports.view', { places: true }), async (req, res) => {
  const { studentId } = req.params;

  if (!can(req.user, 'reports.view') && !(await covers(req.user, studentId, 'class_reports.view')) && !(await teacherOwnsStudent(req.user.userId, studentId))) {
    return res.status(403).json({ error: 'This student is not on one of your rosters' });
  }

  const from = req.query.from ? await dayEdge(req.query.from) : new Date(Date.now() - 30 * 86400_000);
  // End-of-day inclusive: if caller passes 2026-06-30, include the full day
  const to = req.query.to ? await dayEdge(req.query.to, { end: true }) : new Date();

  const { rows: [student] } = await query(`SELECT full_name FROM users WHERE id = $1 AND role = 'student'`, [studentId]);
  if (!student) return res.status(404).json({ error: 'Student not found' });

  const pdfBuffer = await generateParentReport(studentId, { from, to });
  const safeName = (student.full_name || studentId).replace(/[^a-z0-9]/gi, '-').toLowerCase();
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="parent-report-${safeName}.pdf"`,
  });
  res.send(pdfBuffer);
});

module.exports = router;
