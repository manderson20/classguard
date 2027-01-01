const { Router } = require('express');
const { authenticate }   = require('../middleware/auth');
const { requirePermission, requireStaff } = require('../middleware/permissions');
const teacherUtilization = require('../services/teacherUtilization');
const schoolTime = require('../services/schoolTime');
const usage = require('../services/usage');
const changeLog = require('../services/changeLog');
const { listSchools } = require('../services/schools');

const schoolDate = async (daysAgo) =>
  schoolTime.clock(new Date(Date.now() - daysAgo * 86400_000), await schoolTime.getTimeZone()).date;

const router = Router();

// Everything here is for Overview > ClassGuard Usage. ?days=7|30|year&school=<id>
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const filters = (req) => ({
  days: String(req.query.days || '30'), school: UUID.test(req.query.school) ? req.query.school : null,
  area: req.query.area ? String(req.query.area) : null, page: req.query.page,
});
const sendCsv = (res, name, text) => res.type('text/csv').attachment(name).send(text);
const seeUse = [authenticate, requirePermission('staff_analytics.view', { places: true })];
const seeChanges = [authenticate, requirePermission('change_log.view')];

// POST /api/v1/analytics/page { page } — a member of staff opened this page.
router.post('/page', authenticate, requireStaff, async (req, res) => {
  // While viewing as a teacher, it isn't the teacher who looks.
  if (!req.user.impersonatedBy && req.user.userId) await usage.opened(req.user.userId, req.body?.page);
  res.status(204).end();
});

router.get('/usage', ...seeUse, async (req, res) => res.json(await usage.overview(req.user, filters(req))));
router.get('/usage/people', ...seeUse, async (req, res) => res.json(await usage.people(req.user, filters(req))));
router.get('/usage/export.csv', ...seeUse, async (req, res) => (req.query.tab === 'people'
  ? sendCsv(res, 'classguard-usage-by-person.csv', await usage.peopleCsv(req.user, filters(req)))
  : sendCsv(res, 'classguard-usage.csv', await usage.overviewCsv(req.user, filters(req)))));

// Who changed what, for the whole district.
router.get('/changes', ...seeChanges, async (req, res) => {
  const wanted = filters(req);
  const [found, areas, schools] = await Promise.all([changeLog.list(req.user, wanted), changeLog.areas(wanted), listSchools()]);
  res.json({ ...found, areas, schools: schools.map(({ id, name }) => ({ id, name })) });
});
router.get('/changes/export.csv', ...seeChanges, async (req, res) => sendCsv(res, 'classguard-changes.csv', await changeLog.csv(req.user, filters(req))));

// POST /api/v1/analytics/staff/utilization/recompute
// Manual trigger for the nightly reconciliation job — useful right after
// configuring the bell schedule, instead of waiting for 4:30am.
router.post('/staff/utilization/recompute', authenticate, requirePermission('staff_analytics'), async (req, res) => {
  const from = req.body.from || await schoolDate(30);
  const to   = req.body.to   || await schoolDate(0);
  await teacherUtilization.computeTeacherUtilization(from, to);
  res.json({ ok: true, from, to });
});

module.exports = router;
