// Changing the address of this ClassHawk. See services/siteMove.js.
const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const { authenticate } = require('../middleware/auth');
const { requirePermission, requireStaff } = require('../middleware/permissions');
const acmeTls  = require('../services/acmeTls');
const siteMove = require('../services/siteMove');

const router = Router();
const auth = [authenticate, requirePermission('site_address')];

// What can't be done now comes back as a sentence.
const run = (work) => async (req, res) => {
  try {
    res.json(await work(req) || { ok: true });
  } catch (err) {
    if (!(err instanceof siteMove.MoveError)) throw err;
    res.status(409).json({ error: err.message });
  }
};

// Asked by this server itself, at the new name: did it arrive at the same server?
router.get('/hello/:token', rateLimit({ windowMs: 60_000, max: 60, standardHeaders: true, legacyHeaders: false }),
  (req, res) => res.status(siteMove.isToken(req.params.token) ? 200 : 404).json({}));

// The bar that tells staff at the old address about the new one.
router.get('/new', authenticate, requireStaff, async (req, res) => {
  const row = await siteMove.current();
  res.json({ old: row.move_switched_at ? row.move_from : null, new: row.move_switched_at ? row.move_to : null });
});

router.get('/remaining', ...auth, run(() => siteMove.remaining()));
router.get('/check', ...auth, run(() => siteMove.checkDns()));

router.post('/start',      ...auth, run(req => siteMove.start(req.body?.domain)));
router.post('/dns-record', ...auth, run(() => siteMove.addOwnRecord()));
router.post('/switch',     ...auth, run(req => siteMove.switchTo({ anyway: req.body?.anyway === true })));
router.post('/back',       ...auth, run(() => siteMove.goBack()));
router.post('/cancel',     ...auth, run(() => siteMove.cancel()));
router.post('/finish',     ...auth, run(() => siteMove.finish()));
router.put('/steps/:key',  ...auth, run(req => siteMove.tick(req.params.key, req.body?.done === true)));

// One certificate for both names, in the way the current one was made. By hand, it
// answers with the DNS records to add, and confirm asks for the certificate. A DNS
// record can take minutes to be seen, longer than a browser waits, so the work goes
// on by itself and the page asks how it is going (`requesting`).
let working = null;
const PATIENCE_MS = 20_000;
const forMove = (work) => run(async () => {
  const { move_to: to, provider } = await acmeTls.getConfig();
  if (!to) throw new siteMove.MoveError('No change of address is under way');
  if (!working) {
    working = work(provider).finally(() => { working = null; siteMove.forget(); });
    working.catch(err => console.error('[site-address] certificate:', err.message));
  }
  let timer;
  try {
    await Promise.race([working, new Promise(done => { timer = setTimeout(done, PATIENCE_MS); })]);
  } catch (err) {
    throw new siteMove.MoveError(`No certificate yet. ${err.message}`);
  } finally { clearTimeout(timer); }
  return status();
});
const status = async () => ({ ...await siteMove.status(), requesting: !!working });

router.get('/', ...auth, run(status));
router.post('/certificate', ...auth, forMove(async (provider) => {
  if (provider !== 'manual') return acmeTls.issueAutomatic();
  const { records } = await acmeTls.startManualChallenge();
  return records.length ? null : acmeTls.completeManualChallenge();
}));
router.post('/certificate/confirm', ...auth, forMove(() => acmeTls.completeManualChallenge()));

module.exports = router;
