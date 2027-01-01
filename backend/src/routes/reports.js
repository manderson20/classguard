// Generic reports framework -- see services/reports.js for the report
// type registry. A role limited to some schools or OUs makes the reports marked
// `places`, about its own people only, and finds back only those it made itself.
// Admin-only (not teacher-relevant: IPAM/DNS-fleet-wide/
// device-inventory data isn't roster-scoped the way student data is).
const { Router } = require('express');
const { pool } = require('../db');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { REPORT_TYPES, runReport } = require('../services/reports');
const { can } = require('../services/permissions');
const { limitsOf, classIn, namesOf } = require('../services/places');
const filteringReports = require('../services/filteringReports');
const { dayEdge } = require('../services/schoolTime');

const router = Router();
const auth = [authenticate, requirePermission('reports')];
const inPlaces = [authenticate, requirePermission('reports', { places: true })];

// Where a limited role's reports reach, or null for the whole district. Sorted, so a
// saved report can be compared with what the role covers now.
function placesOf(req) {
  if (can(req.user, req.method === 'GET' ? 'reports.view' : 'reports.edit')) return null;
  const { schools, ous } = limitsOf(req.user, ...req.allowedBy);
  return { schools: [...schools].sort(), ous: [...ous].sort() };
}
// SQL: reports this person may open.
function mine(req, values) {
  const places = placesOf(req);
  if (!places) return 'true';
  values.push(req.user.userId, JSON.stringify(places));
  return `(gr.generated_by = $${values.length - 1} AND gr.params->'places' = $${values.length}::jsonb)`;
}

router.get('/types', ...inPlaces, (req, res) => {
  const limited = !!placesOf(req);
  res.json(Object.entries(REPORT_TYPES).filter(([, def]) => !limited || def.places).map(([key, def]) => ({
    key, label: def.label, description: def.description, params: def.params,
  })));
});

router.get('/history', ...inPlaces, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 30, 100);
  const values = [limit];
  const { rows } = await pool.query(
    `SELECT gr.id, gr.report_type, gr.params - 'places' AS params, gr.format, gr.summary, gr.generated_at, u.full_name AS generated_by_name
     FROM generated_reports gr
     LEFT JOIN users u ON u.id = gr.generated_by
     WHERE ${mine(req, values)}
     ORDER BY gr.generated_at DESC LIMIT $1`,
    values
  );
  res.json(rows);
});

router.post('/generate', ...inPlaces, async (req, res) => {
  const { type, from, to, session_id } = req.body;
  if (!REPORT_TYPES[type]) return res.status(400).json({ error: 'Unknown report type' });

  const places = placesOf(req);
  if (places && !REPORT_TYPES[type].places) return res.status(403).json({ error: 'This report covers the whole district' });

  const params = {};
  if (REPORT_TYPES[type].params.includes('from'))       params.from       = from ? await dayEdge(from) : new Date(Date.now() - 30 * 86400_000);
  if (REPORT_TYPES[type].params.includes('to'))         params.to         = to   ? await dayEdge(to, { end: true }) : new Date();
  if (REPORT_TYPES[type].params.includes('session_id')) {
    if (!session_id) return res.status(400).json({ error: 'session_id is required for this report type' });
    params.session_id = session_id;
    if (places) {
      const values = [String(session_id)];
      const { rows } = await pool.query(
        `SELECT 1 FROM classpulse_sessions cs WHERE cs.id::text = $1 AND ${classIn(places, 'cs.class_id', values)}`, values);
      if (!rows.length) return res.status(404).json({ error: 'Session not found' });
    }
  }
  if (places) params.places = places;

  try {
    const { summary, pdfBuffer } = await runReport(type,
      places ? { ...params, places: { ...places, names: await namesOf(places) } } : params);
    const { rows: [saved] } = await pool.query(
      `INSERT INTO generated_reports (report_type, params, format, summary, file_data, generated_by)
       VALUES ($1,$2,'pdf',$3,$4,$5) RETURNING id`,
      [type, JSON.stringify(params), JSON.stringify(summary), pdfBuffer, req.user.userId]
    );
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${type}-${saved.id}.pdf"`,
      'X-Report-Id': saved.id,
    });
    res.send(pdfBuffer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// The monthly filtering report: who gets it, and every one made so far.
router.get('/filtering', ...auth, async (req, res) => {
  res.json(await filteringReports.overview());
});

router.put('/filtering', ...auth, async (req, res) => {
  try {
    res.json({ emails: await filteringReports.setEmails(req.body.emails) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.post('/filtering/send', ...auth, async (req, res) => {
  try {
    res.json(await filteringReports.sendNow());
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.get('/filtering/:month', ...auth, async (req, res) => {
  const pdf = await filteringReports.pdf(req.params.month);
  if (!pdf) return res.status(404).json({ error: 'Report not found' });
  res.type('application/pdf').attachment(`filtering-report-${req.params.month}.pdf`).send(pdf);
});

router.get('/:id/download', ...inPlaces, async (req, res) => {
  const values = [req.params.id];
  const { rows: [report] } = await pool.query(
    `SELECT gr.report_type, gr.file_data FROM generated_reports gr WHERE gr.id::text = $1 AND ${mine(req, values)}`, values);
  if (!report) return res.status(404).json({ error: 'Report not found' });
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${report.report_type}-${req.params.id}.pdf"`,
  });
  res.send(report.file_data);
});

module.exports = router;
