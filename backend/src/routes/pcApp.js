// ClassGuard for Windows and Linux. Administrators download the installers here,
// and each PC checks in for its settings. The same as routes/macApp.js where it
// can be: PCs share its tables, so teachers' controls work in mixed classes.
const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const { query, withTransaction } = require('../db');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { keyMatches } = require('../services/macApp');
const pcApp      = require('../services/pcApp');
const macAppUse  = require('../services/macAppUse');
const macControl = require('../services/macControl');
const staffCodes = require('../services/staffCodes');
const { ouRules, neverLockedMacSql } = require('../services/neverLocked');

const router = Router();
const admin  = [authenticate, requirePermission('pc_app')];

const text = (v, max = 100) => (typeof v === 'string' ? v.replace(/\p{Cc}/gu, '').trim().slice(0, max) || null : null);
const limiter = (max) => rateLimit({ windowMs: 15 * 60 * 1000, max, standardHeaders: true, legacyHeaders: false });
const serialOf = (v) => {
  const serial = text(v, 40)?.toUpperCase();
  return serial && /^[A-Z0-9-]+$/.test(serial) ? serial : null;
};

// ---------------------------------------------------------------------------
// Public: the programs have no secrets in them.
// ---------------------------------------------------------------------------
router.get('/download/:platform', limiter(3000), (req, res) => {
  const { platform } = req.params;
  if (!Object.hasOwn(pcApp.PLATFORMS, platform) || !pcApp.release?.files[platform]) {
    return res.status(404).json({ error: 'This ClassGuard version does not include that app' });
  }
  res.set('Cache-Control', 'no-cache');
  res.download(pcApp.filePath(platform), pcApp.PLATFORMS[platform], { cacheControl: false });
});

// Each PC asks this every minute and installs once an hour, or right away when
// `request` is new ("Update now"). It only installs a program signed with the key
// that it was built with.
router.get('/update', limiter(20_000), async (req, res) => {
  const { platform } = req.query;
  const serial = serialOf(req.query.serial);
  const file = typeof platform === 'string' && Object.hasOwn(pcApp.PLATFORMS, platform) && pcApp.canUpdateItself(platform)
    ? pcApp.release.files[platform] : null;
  res.set('Cache-Control', 'no-cache');
  if (!file) return res.json({ version: null, request: null });
  const { version } = pcApp.release;
  const { auto_update: enabled } = await pcApp.getConfig();
  const { rows: [asked] } = serial ? await query(
    'SELECT update_requested_at AS at FROM mac_app_devices WHERE serial_number = $1 AND update_version = $2', [serial, version]
  ) : { rows: [] };
  res.json({ version: enabled || asked ? version : null, request: asked?.at.toISOString() || null, sha256: file.sha256, signature: file.signature });
});

// ---------------------------------------------------------------------------
// POST /check-in — each PC, once a minute. Only the service on the PC has the
// school's key and the PC's own, and students can't read either. The first key
// that a PC sends is kept, as for Macs.
// ---------------------------------------------------------------------------
router.post('/check-in', limiter(20_000), async (req, res) => {
  const config = await pcApp.getConfig();
  if (!keyMatches(req.get('X-ClassGuard-Key'), config.enrollment_key)) {
    return res.status(401).json({ error: 'Unknown enrollment key' });
  }
  const body = req.body || {};
  const serial  = serialOf(body.serial_number);
  const keyHash = macAppUse.hashDeviceKey(req.get('X-ClassGuard-Device-Key'));
  if (!serial || !keyHash || !['windows', 'linux'].includes(body.system)) {
    return res.status(400).json({ error: 'serial_number, system and a device key are required' });
  }
  const { system } = body;
  const name  = text(body.console_user);
  const email = text(body.email, 254);
  const matchNames = config.match_names;
  const user  = name ? await pcApp.findUser({ email, name, matchNames }) : null;
  const administrator = body.administrator === true;
  const uptime = body.uptime_seconds;
  const { rows: [reported] } = await query(
    `INSERT INTO mac_app_devices
       (serial_number, system, computer_name, console_user, signed_in_user_id, signed_in_other, administrator, os_version, app_version, problem,
        last_ip, update_error, key_hash, booted_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW() - make_interval(secs => $14::float8))
     ON CONFLICT (serial_number) DO UPDATE SET
       system = EXCLUDED.system, computer_name = EXCLUDED.computer_name, console_user = EXCLUDED.console_user,
       signed_in_user_id = EXCLUDED.signed_in_user_id, signed_in_other = EXCLUDED.signed_in_other, administrator = EXCLUDED.administrator,
       os_version = EXCLUDED.os_version, app_version = EXCLUDED.app_version, problem = EXCLUDED.problem,
       last_ip = EXCLUDED.last_ip, update_error = EXCLUDED.update_error, key_hash = EXCLUDED.key_hash,
       booted_at = EXCLUDED.booted_at, last_seen_at = NOW()
     WHERE mac_app_devices.system <> 'mac' AND (mac_app_devices.key_hash IS NULL OR mac_app_devices.key_hash = EXCLUDED.key_hash)
     RETURNING 1`,
    [serial, system, text(body.computer_name), name, user?.id || null, !user && (administrator || !!email), administrator,
      text(body.os_version, 60), text(body.app_version, 20), text(body.problem, 300), req.ip, text(body.update_error, 300), keyHash,
      Number.isFinite(uptime) && uptime >= 0 && uptime < 10 * 365 * 86_400 ? uptime : null]
  );
  const server_time = Date.now() / 1000; // for a PC whose clock is wrong
  if (!reported) {
    // It has the school's key but not this PC's own, so nothing it says is kept.
    await query('UPDATE mac_app_devices SET key_conflict_at = NOW() WHERE serial_number = $1', [serial]);
    return res.json({ staff_codes: null, record_app_use: false, server_time });
  }
  const of = text(body.app_use_user);
  const from = of && of !== name
    ? { name: of, user: await pcApp.findUser({ email: text(body.app_use_email, 254), name: of, matchNames }) } : null;
  const appUse = await macAppUse.handleCheckIn({
    serial, system, mode: config.app_use_mode, verified: true, consoleUser: name, appUse: body.app_use, from,
  });
  res.json({ staff_codes: await staffCodes.forMac(serial), ...appUse, server_time });
});

// ---------------------------------------------------------------------------
// The teacher's controls, as for Macs (routes/macApp.js).
// ---------------------------------------------------------------------------
const perPc = (max) => rateLimit({
  windowMs: 15 * 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => String(req.body?.serial_number).slice(0, 40).toUpperCase(),
});
async function ownKey(req, res, next) {
  const config = await pcApp.getConfig();
  if (!keyMatches(req.get('X-ClassGuard-Key'), config.enrollment_key)) {
    return res.status(401).json({ error: 'Unknown enrollment key' });
  }
  const serial = serialOf(req.body?.serial_number);
  const { rows: [pc] } = await query(
    "SELECT console_user FROM mac_app_devices WHERE serial_number = $1 AND key_hash = $2 AND system <> 'mac'",
    [serial, macAppUse.hashDeviceKey(req.get('X-ClassGuard-Device-Key'))]
  );
  if (!pc) return res.status(403).json({ error: 'This PC has to check in with its own key first' });
  req.serial = serial;
  req.consoleUser = pc.console_user;
  next();
}
// A lock or a picture must not go to or come from the next person at a shared PC.
function samePerson(req, res, next) {
  if (text(req.body.console_user) === req.consoleUser) return next();
  res.status(412).json({ error: 'Someone else is signed in, so this PC has to check in first' });
}

router.post('/live', limiter(300_000), perPc(6000), ownKey, samePerson, async (req, res) => {
  const closed = new Promise(resolve => { res.on('close', resolve); });
  const answer = await macControl.waitForChange(req.serial, text(req.body.rev, 40), closed);
  if (answer) res.json(answer);
  else if (!res.destroyed) res.status(409).json({ error: 'Replaced by a newer request' });
});

router.post('/reply', limiter(300_000), perPc(6000), ownKey, samePerson, (req, res) => {
  macControl.receive(req.serial, req.body);
  res.json({ ok: true });
});

router.post('/override', limiter(300_000), perPc(1000), ownKey, async (req, res) => {
  const name = text(req.body.console_user);
  const { match_names: matchNames } = await pcApp.getConfig();
  // It can be about someone who signed out since.
  const student = name && name !== req.consoleUser ? await pcApp.findUser({ email: text(req.body.email, 254), name, matchNames }) : undefined;
  const error = await staffCodes.report(req.serial, req.body, student);
  if (error) return res.status(400).json({ error });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
router.get('/', ...admin, async (req, res) => {
  const config = await pcApp.getConfig();
  res.json({
    server_url:   config.server_url,
    auto_update:  config.auto_update,
    chrome_only:  config.chrome_only,
    match_names:  config.match_names,
    app_use_mode: config.app_use_mode,
    version:      pcApp.release?.version || null,
    // Without a signature, PCs have to be updated by installing again.
    updates_itself: { windows: pcApp.canUpdateItself('windows-amd64'), linux: pcApp.canUpdateItself('linux-amd64') },
  });
});

router.put('/', ...admin, async (req, res) => {
  const current = await pcApp.getConfig();
  const values = ['auto_update', 'chrome_only', 'match_names'].map(name => req.body?.[name] ?? current[name]);
  if (!values.every(v => typeof v === 'boolean')) {
    return res.status(400).json({ error: 'auto_update, chrome_only and match_names must be true or false' });
  }
  await query('UPDATE pc_app_config SET auto_update = $1, chrome_only = $2, match_names = $3, updated_at = NOW()', values);
  res.json({ ok: true });
});

// These carry the school's key, so they need more than a look at the page.
router.get('/installer/:system', authenticate, requirePermission('pc_app.edit'), async (req, res) => {
  const { system } = req.params;
  if (!Object.hasOwn(pcApp.installers, system)) return res.status(404).json({ error: 'There is an installer for windows and for linux' });
  if (!pcApp.release) return res.status(409).json({ error: 'This ClassGuard version does not include the Windows and Linux app' });
  const config = await pcApp.getConfig();
  if (!config.server_url) return res.status(409).json({ error: 'Set the server address on the Mac App page first' });
  const { content, name, type } = pcApp.installers[system](config);
  res.set({ 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
  res.send(content);
});

router.get('/devices', ...admin, async (req, res) => {
  const { rows } = await query(
    `SELECT d.serial_number, d.system, d.computer_name, d.console_user, d.administrator, d.signed_in_other, d.os_version, d.app_version, d.problem,
       d.last_ip, d.update_error, d.update_version, d.booted_at, d.last_seen_at, d.key_conflict_at, d.never_cover,
       d.last_seen_at > NOW() - INTERVAL '3 minutes' AS online, i.assigned_user,
       u.full_name AS person, u.email AS person_email, u.role AS person_role,
       CASE WHEN u.id IS NULL AND NOT d.signed_in_other THEN ${neverLockedMacSql('d.serial_number', '$1')} ELSE false END AS never_locked
     FROM mac_app_devices d
     LEFT JOIN users u ON u.id = d.signed_in_user_id
     LEFT JOIN LATERAL (
       SELECT assigned_user FROM integration_devices
       WHERE UPPER(serial_number) = d.serial_number AND assigned_user IS NOT NULL LIMIT 1
     ) i ON true
     WHERE d.system <> 'mac'
     ORDER BY d.last_seen_at DESC`, [await ouRules()]
  );
  res.json(rows.map(pc => ({ ...pc, can_update_now: pcApp.canUpdateNow(pc) })));
});

// Never lock this PC, block its apps or close its browsers.
router.patch('/devices/:serial', ...admin, async (req, res) => {
  const { never_cover } = req.body || {};
  if (typeof never_cover !== 'boolean') return res.status(400).json({ error: 'never_cover must be true or false' });
  const { rowCount } = await query(
    "UPDATE mac_app_devices SET never_cover = $2 WHERE serial_number = $1 AND system <> 'mac'", [req.params.serial, never_cover]);
  if (!rowCount) return res.status(404).json({ error: 'This PC is not on the list' });
  res.json({ ok: true });
});

// "Update now" for some PCs, or for all of them without serial_numbers.
router.post('/devices/update', authenticate, requirePermission('pc_app_update.edit'), async (req, res) => {
  const serials = req.body?.serial_numbers;
  if (serials !== undefined && !(Array.isArray(serials) && serials.length && serials.every(s => typeof s === 'string'))) {
    return res.status(400).json({ error: 'serial_numbers must be a list' });
  }
  const version = pcApp.release?.version;
  if (!version) return res.status(404).json({ error: 'This ClassGuard version does not include the Windows and Linux app' });
  const requested = await withTransaction(async (client) => {
    const { rows } = await client.query("SELECT serial_number, app_version, system FROM mac_app_devices WHERE system <> 'mac'");
    const chosen = rows.filter(pc => (!serials || serials.includes(pc.serial_number)) && pcApp.canUpdateNow(pc)).map(pc => pc.serial_number);
    if (!chosen.length) return 0;
    await client.query(
      'UPDATE mac_app_devices SET update_version = $1, update_requested_at = NOW(), update_error = NULL WHERE serial_number = ANY($2)', [version, chosen]);
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, 'pc_app_update_now', 'pc', $2)`,
      [req.user.userId, JSON.stringify({ version, serial_numbers: chosen })]);
    return chosen.length;
  });
  res.json({ requested });
});

// A PC that was wiped makes a new key, which is refused until it's allowed here.
router.post('/devices/:serial/reset-key', ...admin, async (req, res) => {
  const { rowCount } = await query(
    "UPDATE mac_app_devices SET key_hash = NULL, key_conflict_at = NULL WHERE serial_number = $1 AND system <> 'mac'", [req.params.serial]);
  if (!rowCount) return res.status(404).json({ error: 'This PC is not on the list' });
  res.json({ ok: true });
});

// For a PC that has been retired. One that still has the app comes back.
router.delete('/devices/:serial', ...admin, async (req, res) => {
  await query("DELETE FROM mac_app_devices WHERE serial_number = $1 AND system <> 'mac'", [req.params.serial]);
  res.status(204).end();
});

module.exports = router;
