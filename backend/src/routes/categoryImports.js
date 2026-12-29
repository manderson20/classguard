// Website list import wizard (Policies & Safety > Import Website List).
// The browser reads the file and sends only site names, counts and an optional
// category, so nothing else in it (such as a student column) reaches the server.
const express = require('express');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { analyze, categoryOptions, save, history, undo } = require('../services/siteListImport');
const { can }               = require('../services/permissions');
const { policiesFor }       = require('../services/siteListBlocking');
const { normalizeSite }     = require('../services/siteSuggest');
const { lookupSite }        = require('../services/siteLookup');

const router = express.Router();
const auth   = [authenticate, requirePermission('category_import')];
const LOOKUP_BATCH = 20;

// Bad input answers 400 with a message for the person; the rest is a 500.
const handle = fn => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
};

router.get('/', ...auth, async (req, res) => res.json(await history()));

router.get('/options', ...auth, async (req, res) => res.json(await categoryOptions()));

router.post('/analyze', ...auth, handle(async (req, res) => res.json(await analyze(req.body?.sites))));

// Reads the home page of up to 20 sites. The page calls this in batches.
router.post('/lookup', ...auth, async (req, res) => {
  const hosts = Array.isArray(req.body?.hosts) ? req.body.hosts : [];
  if (!hosts.length || hosts.length > LOOKUP_BATCH) return res.status(400).json({ error: `Send 1 to ${LOOKUP_BATCH} sites` });
  const clean = [...new Set(hosts.map(h => normalizeSite(h).host).filter(Boolean))];
  res.json(await Promise.all(clean.map(h => lookupSite(h))));
});

// The policies a person can apply blocking choices to, with their current
// rules for these sites.
router.post('/policies', ...auth, requirePermission('policies.edit'), async (req, res) => {
  const hosts = (Array.isArray(req.body?.hosts) ? req.body.hosts : []).slice(0, 20_000).map(h => normalizeSite(h).host).filter(Boolean);
  res.json(await policiesFor(hosts));
});

router.post('/', ...auth, handle(async (req, res) => {
  const { name, sites, blocking } = req.body || {};
  if (blocking?.length && !can(req.user, 'policies.edit')) {
    return res.status(403).json({ error: 'Your role can categorize sites but not change policies' });
  }
  res.status(201).json(await save({ name, sites, blocking, userId: req.user.userId }));
}));

router.delete('/:id', ...auth, handle(async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(404).json({ error: 'Not found' });
  const result = await undo(req.params.id, { canEditPolicies: can(req.user, 'policies.edit') });
  if (!result) return res.status(404).json({ error: 'That import was already undone' });
  res.json(result);
}));

module.exports = router;
