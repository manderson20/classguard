// Passive mode: ClassGuard records what it would block without blocking it,
// until a super admin turns it off or the time they chose is up. See services/dryRun.js and passiveMode.js.
const express = require('express');
const { query } = require('../db');
const { authenticate }      = require('../middleware/auth');
const { requireSuperadmin } = require('../middleware/roles');
const { requirePermission } = require('../middleware/permissions');
const { currentState, setPassive } = require('../services/dryRun');
const passiveMode = require('../services/passiveMode');

const router = express.Router();
const MINUTES = [30, 60, 120, 240];
const view   = [authenticate, requirePermission('passive_results.view')];

const handle = fn => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
};

const describe = state => ({
  on: !!state, since: state?.enabledAt ?? null, enabled_by: state?.enabledBy ?? null, ends_at: state?.expiresAt ?? null,
});

// For the bar at the top of every page.
router.get('/status', authenticate, requirePermission('dry_run'), handle(async () => {
  const state = await currentState();
  return { on: !!state, ends_at: state?.expiresAt ?? null, test_classes: state ? (await passiveMode.testClasses()).length : 0 };
}));

router.get('/', ...view, handle(async () => ({ ...describe(await currentState()), policies: await passiveMode.policies(), test_classes: await passiveMode.testClasses() })));

// Body: { on: true | false, minutes?: 30 | 60 | 120 | 240, confirmation: 'CONFIRM' }.
// Without minutes it stays on until it's turned off. Either way changes what
// every student can open, so both need the confirmation.
router.put('/', authenticate, requireSuperadmin, handle(async (req) => {
  const { on, minutes = null, confirmation } = req.body || {};
  if (typeof on !== 'boolean') throw Object.assign(new Error('Choose on or off'), { status: 400 });
  if (minutes !== null && !MINUTES.includes(minutes)) throw Object.assign(new Error('Choose 30 minutes, 1, 2 or 4 hours, or no end time'), { status: 400 });
  if (confirmation !== 'CONFIRM') throw Object.assign(new Error('Type CONFIRM to confirm'), { status: 400 });
  const state = await setPassive(on, req.user.email || req.user.userId, minutes);
  await query(
    `INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, 'passive_mode', 'settings', $2)`,
    [req.user.userId || null, JSON.stringify({ on, ...(on && { minutes }) })]).catch(err => console.error('[passive-mode] audit:', err.message));
  return describe(state);
}));

router.get('/results', ...view, handle(({ query: q }) => passiveMode.list({
  source: q.source, days: q.days, search: q.search, policy: q.policy, stopped: q.stopped === 'true', page: q.page,
})));

router.get('/results.csv', ...view, async (req, res) => {
  const { source = 'chrome', days, policy } = req.query;
  if (!['chrome', 'network', 'mac'].includes(source)) return res.status(400).json({ error: 'Choose pages, network or Macs' });
  res.type('text/csv').attachment(`classguard-would-block-${source}.csv`).send(await passiveMode.csv({ source, days, policy }));
});

// Classes that get real blocking while everyone else stays passive.
const classes = [authenticate, requirePermission('passive_classes.edit')];
router.get('/classes', ...classes, handle(req => passiveMode.findClasses(req.query.search)));
router.put('/classes/:id', ...classes, handle(req => passiveMode.setTestClass(req.params.id, true, req.user.userId)));
router.delete('/classes/:id', ...classes, handle(req => passiveMode.setTestClass(req.params.id, false, req.user.userId)));

// Only reads: the uploaded list is checked and not kept.
router.post('/compare', ...view, handle(({ body }) => passiveMode.compare({
  sites: body?.sites, policyId: body?.policy_id, days: body?.days,
})));

router.delete('/results', authenticate, requirePermission('passive_results.delete'), handle(async () => {
  await passiveMode.clear();
  return { ok: true };
}));

module.exports = router;
