// Windows Import: DHCP networks and DNS zones from a Windows server. Mounted at
// /api/v1/windows-import.
const express = require('express');
const router  = express.Router();
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { can } = require('../services/permissions');
const windowsImport = require('../services/windowsImport');

// Each part needs the permission of the page where it ends up.
const PARTS = { subnets: 'dhcp.edit', zones: 'dns_records.edit', forwardZones: 'network.edit' };
const auth  = [authenticate, requirePermission(...Object.values(PARTS))];

const choices = (body) => ({ dns: body.dns === 'windows' ? 'windows' : 'classguard', dynamic: body.dynamic !== false });

const answer = (work) => async (req, res) => {
  try {
    res.json(await work(req));
  } catch (err) {
    if (!err.status && err.code) console.error('[windows-import]', err.message);
    res.status(err.status || (err.code ? 500 : 400)).json({ error: err.message });
  }
};

// POST /preview  { file, dns, dynamic }  saves nothing
router.post('/preview', ...auth, answer(async (req) => {
  const plan = await windowsImport.preview(req.body.file, choices(req.body));
  for (const [part, permission] of Object.entries(PARTS)) {
    if (can(req.user, permission)) continue;
    if (plan[part].length) (plan.hidden ||= []).push(part);
    plan[part] = [];
    if (part === 'subnets') plan.keaProblem = null;
  }
  return plan;
}));

// POST /  { file, dns, dynamic, subnets, zones, forwardZones, turn_on }
router.post('/', ...auth, answer(async (req) => {
  const picked = {};
  for (const [part, permission] of Object.entries(PARTS)) {
    picked[part] = Array.isArray(req.body[part]) ? req.body[part] : [];
    if (picked[part].length && !can(req.user, permission)) {
      throw Object.assign(new Error('You do not have permission to import everything you picked.'), { status: 403 });
    }
  }
  if (!Object.values(picked).some(p => p.length)) throw new Error('Pick at least one thing to import.');
  return windowsImport.run(req.body.file, choices(req.body), picked, { turnOn: req.body.turn_on === true, userId: req.user.id });
}));

module.exports = router;
