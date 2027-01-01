// ClassGuard for Mac. MDMs and Macs download the app from this server, and
// each Mac checks in here for its settings.
const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const { query, withTransaction } = require('../db');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const macApp     = require('../services/macApp');
const macLocation = require('../services/macLocation');
const macAppUse   = require('../services/macAppUse');
const macControl  = require('../services/macControl');
const macSiteFilter = require('../services/macSiteFilter');
const staffCodes  = require('../services/staffCodes');
const { ouRules, neverLockedMacSql } = require('../services/neverLocked');

const router = Router();
const admin  = [authenticate, requirePermission('mac_app')];

const text = (v, max = 100) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const limiter = (max) => rateLimit({ windowMs: 15 * 60 * 1000, max, standardHeaders: true, legacyHeaders: false });

// The server address and school name are already known to ClassGuard, so an
// admin only sets them here to use something different.
async function getConfig() {
  const { rows: [row] } = await query(
    `SELECT c.*,
       (SELECT value FROM settings WHERE key = 'blockpage_school_name') AS school_name,
       (SELECT domain FROM tls_config WHERE enabled AND domain IS NOT NULL LIMIT 1) AS tls_domain
     FROM mac_app_config c`
  );
  const { school_name, tls_domain, ...config } = row;
  return {
    ...config,
    server_url:        config.server_url || (tls_domain ? macApp.normalizeServerUrl(`https://${tls_domain}`) : null),
    organization_name: config.organization_name || school_name || 'Your school',
    overrides:         { server_url: config.server_url, organization_name: config.organization_name },
  };
}

// ---------------------------------------------------------------------------
// Public: the package has no secrets in it, and an MDM can't sign in.
// ---------------------------------------------------------------------------
router.get('/ClassGuard.pkg', limiter(3000), (req, res) => {
  if (!macApp.release) return res.status(404).json({ error: 'This ClassGuard version does not include the Mac app' });
  res.set('Cache-Control', 'no-cache');
  // The address stays the same for MDMs and Macs; only the saved file has the version.
  res.download(macApp.PACKAGE_PATH, macApp.packageFile(), { cacheControl: false });
});

router.get('/manifest.plist', limiter(3000), async (req, res) => {
  const { server_url: serverUrl } = await getConfig();
  if (!macApp.release || !serverUrl) return res.status(404).json({ error: 'The Mac app is not set up yet' });
  res.set('Cache-Control', 'no-cache');
  res.type('application/xml').send(macApp.buildManifest({ serverUrl, ...macApp.release }));
});

// Each Mac's updater asks this every minute and installs once an hour, or right
// away when `request` is new ("Update now"). It only installs a
// package signed by the developer who signed the updater itself.
router.get('/update', limiter(20_000), async (req, res) => {
  const { auto_update: enabled } = await getConfig();
  const version = macApp.release?.version || null;
  const serial  = text(req.query.serial, 40)?.toUpperCase();
  const { rows: [asked] } = version && serial ? await query(
    'SELECT update_requested_at AS at FROM mac_app_devices WHERE serial_number = $1 AND update_version = $2', [serial, version]
  ) : { rows: [] };
  res.set('Cache-Control', 'no-cache');
  res.json({ version: enabled || asked ? version : null, request: asked?.at.toISOString() || null });
});

// ---------------------------------------------------------------------------
// POST /check-in — each Mac, once a minute. Reports its status and gets the
// current settings back. X-ClassGuard-Key is shared by every Mac, so by itself
// it only proves that a Mac belongs to the school. From version 0.5.0 a Mac also
// sends a key it made for itself. The first one is kept, and from then on
// nothing without it can report as that Mac. A Mac's user can read both keys,
// so treat what a Mac reports as a claim, and return nothing secret.
// ---------------------------------------------------------------------------
// When a Mac may replace a running filter with a new version, which can drop
// connections for a moment: right away after "Update now", otherwise outside
// school hours, once nobody is using it.
async function filterUpdateTime(serial, askedVersion) {
  if (askedVersion && askedVersion === macApp.release?.version) return 'now';
  const user = await macAppUse.assignedUser(serial);
  return await macAppUse.isSchoolTime(user?.id || null) ? 'later' : 'quiet';
}

router.post('/check-in', limiter(20_000), async (req, res) => {
  const config = await getConfig();
  if (!macApp.keyMatches(req.get('X-ClassGuard-Key'), config.enrollment_key)) {
    return res.status(401).json({ error: 'Unknown enrollment key' });
  }
  const body = req.body || {};
  const serial = text(body.serial_number, 40)?.toUpperCase();
  if (!serial || !/^[A-Z0-9-]+$/.test(serial)) return res.status(400).json({ error: 'serial_number required' });

  const rules   = await ouRules();
  const keyHash = macAppUse.hashDeviceKey(req.get('X-ClassGuard-Device-Key'));
  const uptime  = body.uptime_seconds;
  const { rows: [reported] } = await query(
    `INSERT INTO mac_app_devices
       (serial_number, computer_name, console_user, os_version, app_version, screen_recording, has_profile, last_ip, update_error, location_status, key_hash, booted_at, site_filter_error, filter_update, filter_update_since)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$12,NOW() - make_interval(secs => $13::float8),$14,$15::text,CASE WHEN $15::text IS NOT NULL THEN NOW() END)
     ON CONFLICT (serial_number) DO UPDATE SET
       computer_name = EXCLUDED.computer_name, console_user = EXCLUDED.console_user,
       os_version = EXCLUDED.os_version, app_version = EXCLUDED.app_version,
       screen_recording = EXCLUDED.screen_recording, has_profile = EXCLUDED.has_profile,
       last_ip = EXCLUDED.last_ip, update_error = EXCLUDED.update_error,
       location_status = EXCLUDED.location_status, last_seen_at = NOW(),
       booted_at = EXCLUDED.booted_at, key_hash = EXCLUDED.key_hash,
       site_filter_error = EXCLUDED.site_filter_error, filter_update = EXCLUDED.filter_update,
       filter_update_since = CASE WHEN EXCLUDED.filter_update IS NOT NULL
         THEN COALESCE(mac_app_devices.filter_update_since, NOW()) END
     WHERE mac_app_devices.key_hash IS NULL OR mac_app_devices.key_hash = EXCLUDED.key_hash
     RETURNING update_version, never_cover OR ${neverLockedMacSql('$1', '$11')} AS skip_setup`,
    [serial, text(body.computer_name), text(body.console_user), text(body.os_version, 20), text(body.app_version, 20),
      typeof body.screen_recording === 'boolean' ? body.screen_recording : null, body.has_profile === true, req.ip,
      text(body.update_error, 300), macLocation.parseStatus(body.location_status), rules, keyHash,
      Number.isFinite(uptime) && uptime >= 0 && uptime < 10 * 365 * 86_400 ? uptime : null,
      text(body.site_filter_error, 300), ['waiting', 'restart'].includes(body.filter_update) ? body.filter_update : null]
  );
  // It has the school's key but not this Mac's own. Nothing it says is kept, but
  // it still gets its settings: an erased Mac needs its setup screen.
  const mac = reported || (await query(
    `UPDATE mac_app_devices SET key_conflict_at = NOW() WHERE serial_number = $1
     RETURNING never_cover OR ${neverLockedMacSql('$1', '$2')} AS skip_setup`, [serial, rules]
  )).rows[0] || { skip_setup: false };
  const ask = reported
    ? await macLocation.handleCheckIn({ serial, mode: config.location_mode, location: body.location, ip: req.ip })
    : { is_lost: false, location_every: null };
  const appUse = await macAppUse.handleCheckIn({
    serial, mode: config.app_use_mode, verified: !!reported && !!keyHash, consoleUser: text(body.console_user), appUse: body.app_use,
  });

  res.json({
    gate_enabled:      config.gate_enabled && !mac.skip_setup,
    organization_name: config.organization_name,
    // Only with the Mac's own key, so that one Mac can't collect those of others.
    staff_codes:       reported && keyHash ? await staffCodes.forMac(serial) : null,
    gate_location:     config.gate_location && !mac.skip_setup,
    gate_administrators: config.gate_administrators,
    ...ask,
    ...appUse,
    filter_update_time: config.site_filter ? await filterUpdateTime(serial, mac.update_version) : null,
    // For a Mac whose clock is wrong.
    server_time:       Date.now() / 1000,
  });
});

// ---------------------------------------------------------------------------
// POST /live — each Mac keeps one of these open, and it is answered when a
// teacher locks the Mac, blocks an app or looks at the screen.
// POST /reply — the screen or the open apps, when /live asked for them.
// Both need the Mac's own key, which /check-in saves first. Limited per Mac,
// because a whole school can share one address.
// ---------------------------------------------------------------------------
const perMac = rateLimit({
  windowMs: 15 * 60 * 1000, max: 6000, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => String(req.body?.serial_number).slice(0, 40).toUpperCase(),
});
async function ownKey(req, res, next) {
  const config = req.config = await getConfig();
  if (!macApp.keyMatches(req.get('X-ClassGuard-Key'), config.enrollment_key)) {
    return res.status(401).json({ error: 'Unknown enrollment key' });
  }
  const serial = text(req.body?.serial_number, 40)?.toUpperCase();
  const keyHash = macAppUse.hashDeviceKey(req.get('X-ClassGuard-Device-Key'));
  const { rowCount } = await query(
    'SELECT 1 FROM mac_app_devices WHERE serial_number = $1 AND key_hash = $2', [serial || null, keyHash]
  );
  if (!rowCount) return res.status(403).json({ error: 'This Mac has to check in with its own key first' });
  req.serial = serial;
  next();
}

router.post('/live', limiter(300_000), perMac, ownKey, async (req, res) => {
  const closed = new Promise(resolve => { res.on('close', resolve); });
  const answer = await macControl.waitForChange(req.serial, text(req.body.rev, 40), closed);
  if (answer) res.json(answer);
  else if (!res.destroyed) res.status(409).json({ error: 'Replaced by a newer request' });
});

router.post('/reply', limiter(300_000), perMac, ownKey, (req, res) => {
  macControl.receive(req.serial, req.body);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// POST /override — someone typed an override code on this Mac (services/staffCodes.js).
// ---------------------------------------------------------------------------
const perOverride = rateLimit({
  windowMs: 15 * 60 * 1000, max: 100, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => req.serial,
});
router.post('/override', limiter(300_000), ownKey, perOverride, async (req, res) => {
  const error = await staffCodes.report(req.serial, req.body);
  if (error) return res.status(400).json({ error });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// POST /site-filter — the filter part of the app asks whether a site may open
// ({ host, app }), and without a host three times a minute whether to filter.
// ---------------------------------------------------------------------------
const perFilter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 20_000, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => String(req.body?.serial_number).slice(0, 40).toUpperCase(),
});
router.post('/site-filter', limiter(3_000_000), perFilter, ownKey, async (req, res) => {
  res.json(await macSiteFilter.answer({
    serial: req.serial, host: text(req.body.host, 253), app: text(req.body.app, 200), ip: req.ip, config: req.config,
  }));
});

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
// Whether the profile is still the one that was downloaded last.
function profileStatus(config) {
  if (!macApp.release || !config.server_url) return null;
  const changed = macApp.profileHash(config) !== config.profile_hash;
  return {
    status:        !config.profile_hash ? 'never' : changed ? 'changed' : 'current',
    downloaded_at: config.profile_downloaded_at,
    file:          `${macApp.profileName(config.profile_number + (changed ? 1 : 0))}.mobileconfig`,
  };
}

router.get('/', ...admin, async (req, res) => {
  const config = await getConfig();
  res.json({
    server_url:        config.server_url,
    organization_name: config.organization_name,
    overrides:         config.overrides,
    gate_enabled:      config.gate_enabled,
    gate_location:     config.gate_location,
    gate_administrators: config.gate_administrators,
    location_mode:         config.location_mode,
    location_confirmed_by: config.location_confirmed_by,
    location_confirmed_at: config.location_confirmed_at,
    chrome_only:       config.chrome_only,
    site_filter:       config.site_filter,
    app_use_mode:      config.app_use_mode,
    // School hours come from the bell schedule. Without one, nothing is recorded.
    has_school_hours:  (await macAppUse.schoolHours(null)).length > 0,
    auto_update:       config.auto_update,
    version:           macApp.release?.version || null,
    profile:           profileStatus(config),
    package_url:       config.server_url && macApp.packageUrl(config.server_url),
    manifest_url:      config.server_url && macApp.manifestUrl(config.server_url),
  });
});

router.put('/', ...admin, async (req, res) => {
  const { server_url, organization_name, gate_enabled, gate_location, gate_administrators, auto_update, chrome_only, site_filter } = req.body || {};
  const serverUrl = server_url ? macApp.normalizeServerUrl(server_url) : null;
  if (server_url && !serverUrl) return res.status(400).json({ error: 'Enter the server address starting with https://' });
  for (const [name, value] of Object.entries({ auto_update, gate_location, gate_administrators, chrome_only, site_filter })) {
    if (value !== undefined && typeof value !== 'boolean') return res.status(400).json({ error: `${name} must be true or false` });
  }
  const current = await getConfig();
  await query(
    `UPDATE mac_app_config SET server_url = $1, organization_name = $2, gate_enabled = $3,
       auto_update = $4, gate_location = $5, gate_administrators = $6, chrome_only = $7, site_filter = $8, updated_at = NOW()`,
    [serverUrl, text(organization_name), gate_enabled === true, auto_update ?? current.auto_update,
      gate_location ?? current.gate_location,
      gate_administrators ?? current.gate_administrators, chrome_only ?? current.chrome_only, site_filter ?? current.site_filter]
  );
  res.json({ ok: true });
});

// "All the time" is the school's decision to answer for, so someone has to
// confirm it, and who and when is kept.
router.put('/location-mode', authenticate, requirePermission('mac_location_mode.edit'), async (req, res) => {
  const { mode, confirmed } = req.body || {};
  if (!macLocation.MODES.includes(mode)) return res.status(400).json({ error: 'mode must be "lost" or "always"' });
  if (mode === 'always' && confirmed !== true) {
    return res.status(400).json({ error: 'Confirm that this follows your policy and the law, and that families were told' });
  }
  await macLocation.setMode(mode, req.user);
  res.json({ ok: true });
});

router.put('/app-use-mode', ...admin, async (req, res) => {
  const { mode } = req.body || {};
  if (!macAppUse.MODES.includes(mode)) return res.status(400).json({ error: 'mode must be "always", "school_hours" or "off"' });
  await macAppUse.setMode(mode, req.user);
  res.json({ ok: true });
});

// The profile and the script both carry the enrollment key, so they need a
// signed-in admin.
const sendFile = (build) => async (req, res) => {
  const config = await getConfig();
  if (!macApp.release) return res.status(409).json({ error: 'This ClassGuard version does not include the Mac app' });
  if (!config.server_url) return res.status(409).json({ error: 'Set the server address first' });
  const { content, name, type } = await build({ config, teamId: macApp.release.team_id });
  res.set({ 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
  res.send(content);
};
router.get('/profile', ...admin, sendFile(async ({ config, teamId }) => {
  const { rows: [{ profile_number: number }] } = await query(
    `UPDATE mac_app_config SET profile_number = profile_number + (profile_hash IS DISTINCT FROM $1)::int,
       profile_hash = $1, profile_downloaded_at = NOW() RETURNING profile_number`, [macApp.profileHash(config)]
  );
  const name = macApp.profileName(number);
  return {
    content: macApp.buildProfile({ config, teamId, name }),
    name: `${name}.mobileconfig`, type: 'application/x-apple-aspen-config',
  };
}));
router.get('/install-script', ...admin, sendFile((values) => ({
  content: macApp.buildInstallScript(values), name: 'install-classguard.sh', type: 'text/x-shellscript',
})));

router.get('/devices', ...admin, async (req, res) => {
  const { rows } = await query(
    `SELECT m.*, m.key_hash IS NOT NULL AS has_key, m.last_seen_at > NOW() - INTERVAL '3 minutes' AS online, i.assigned_user,
       COALESCE(m.site_filter_seen_at > NOW() - INTERVAL '3 minutes', false) AS site_filter_on,
       ${neverLockedMacSql('m.serial_number', '$1')} AS never_locked
     FROM mac_app_devices m
     LEFT JOIN LATERAL (
       SELECT assigned_user FROM integration_devices
       WHERE UPPER(serial_number) = m.serial_number AND assigned_user IS NOT NULL
       ORDER BY (source = 'mosyle') DESC LIMIT 1
     ) i ON true
     ORDER BY m.last_seen_at DESC`,
    [await ouRules()]
  );
  res.json(rows.map(({ key_hash, app_use_batch, ...mac }) => ({ ...mac, can_update_now: macApp.canUpdateNow(mac) })));
});

router.patch('/devices/:serial', ...admin, async (req, res) => {
  const { never_cover } = req.body || {};
  if (typeof never_cover !== 'boolean') return res.status(400).json({ error: 'never_cover must be true or false' });
  const { rowCount } = await query('UPDATE mac_app_devices SET never_cover = $2 WHERE serial_number = $1', [req.params.serial, never_cover]);
  if (!rowCount) return res.status(404).json({ error: 'This Mac is not on the list' });
  res.json({ ok: true });
});

// "Update now" for some Macs, or for all of them without serial_numbers. A Mac that
// is offline does it when it's back. Only 0.5.0 and newer look every minute.
router.post('/devices/update', authenticate, requirePermission('mac_app_update.edit'), async (req, res) => {
  const serials = req.body?.serial_numbers;
  if (serials !== undefined && !(Array.isArray(serials) && serials.length && serials.every(s => typeof s === 'string'))) {
    return res.status(400).json({ error: 'serial_numbers must be a list' });
  }
  const version = macApp.release?.version;
  if (!version) return res.status(404).json({ error: 'This ClassGuard version does not include the Mac app' });
  const requested = await withTransaction(async (client) => {
    const { rows } = await client.query('SELECT serial_number, app_version, filter_update FROM mac_app_devices');
    const chosen = rows.filter(mac => (!serials || serials.includes(mac.serial_number)) && macApp.canUpdateNow(mac))
      .map(mac => mac.serial_number);
    if (!chosen.length) return 0;
    await client.query(
      'UPDATE mac_app_devices SET update_version = $1, update_requested_at = NOW(), update_error = NULL WHERE serial_number = ANY($2)', [version, chosen]
    );
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, 'mac_app_update_now', 'mac', $2)`,
      [req.user.userId, JSON.stringify({ version, serial_numbers: chosen })]
    );
    return chosen.length;
  });
  res.json({ requested });
});

// An erased or reinstalled Mac makes a new key, which is refused until an admin
// allows it here. The next key to arrive is kept.
router.post('/devices/:serial/reset-key', ...admin, async (req, res) => {
  const { rowCount } = await query('UPDATE mac_app_devices SET key_hash = NULL, key_conflict_at = NULL WHERE serial_number = $1', [req.params.serial]);
  if (!rowCount) return res.status(404).json({ error: 'This Mac is not on the list' });
  res.json({ ok: true });
});

// For a Mac that has been retired. One that still has the app comes back.
router.delete('/devices/:serial', ...admin, async (req, res) => {
  const { serial } = req.params;
  const { rowCount: lost } = await query('SELECT 1 FROM mac_lost_reports WHERE serial_number = $1 AND found_at IS NULL', [serial]);
  if (lost) return res.status(409).json({ error: 'This Mac is marked lost. Mark it found first.' });
  await query('DELETE FROM mac_locations WHERE serial_number = $1', [serial]);
  await query('DELETE FROM mac_app_devices WHERE serial_number = $1', [serial]);
  res.status(204).end();
});

module.exports = router;
