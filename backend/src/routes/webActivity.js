// The most used sites, searches and videos. See services/webActivity.js, which never
// names anything that fewer than five students used.
const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { can } = require('../services/permissions');
const { limitsOf, namesOf } = require('../services/places');
const { query } = require('../db');
const webActivity = require('../services/webActivity');
const files = require('../services/webActivityFiles');

const router = Router();
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const guard = [authenticate, requirePermission('web_activity.view', { places: true })];
const answer = fn => async (req, res, next) => {
  try { await fn(req, res); } catch (err) { if (!err.status) return next(err); res.status(err.status).json({ error: err.message }); }
};

// Query: from and to, both 'YYYY-MM-DD' and included, and school, an id. In a role
// limited to some places, school only makes them fewer.
async function asked(req) {
  const period = await webActivity.period(req.query);
  const places = can(req.user, 'web_activity.view') ? null : limitsOf(req.user, 'web_activity.view');
  let school = null;
  if (req.query.school) {
    const { rows } = UUID.test(req.query.school) ? await query('SELECT id, name FROM schools WHERE id = $1 AND is_active', [req.query.school]) : { rows: [] };
    if (!rows.length) throw Object.assign(new Error('School not found'), { status: 404 });
    [school] = rows;
  }
  return { period, school, reach: { school: school?.id, places }, places };
}

// Query: also kind, 'sites', 'searches' or 'videos'.
router.get('/', ...guard, answer(async (req, res) => {
  const { period, reach } = await asked(req);
  const [found, since] = await Promise.all([webActivity.top(req.query.kind, period, reach), webActivity.startsLater(period)]);
  res.json({ ...found, fewest: webActivity.FEWEST, since });
}));

// All three lists in one file. Query: also format, 'pdf' or 'csv'.
router.get('/export', ...guard, answer(async (req, res) => {
  const { format } = req.query;
  if (!['pdf', 'csv'].includes(format)) return res.status(400).json({ error: 'format is pdf or csv' });
  const { period, school, reach, places } = await asked(req);
  const lists = {};
  // One after another, so that one file doesn't keep the whole database busy.
  for (const kind of Object.keys(webActivity.KINDS)) lists[kind] = await webActivity.top(kind, period, reach);
  const covers = [school?.name, places && (await namesOf(places)).join(', ')].filter(Boolean).join(', within ') || 'All schools';
  res.attachment(`web-activity-${period.from}-to-${period.to}.${format}`);
  if (format === 'csv') return res.type('text/csv').send(files.csv(lists));
  res.type('application/pdf').send(await files.pdf(lists, { period, covers, since: await webActivity.startsLater(period) }));
}));

module.exports = router;
