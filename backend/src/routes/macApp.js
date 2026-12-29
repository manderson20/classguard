// ClassGuard for Mac. MDMs and Macs download the app from this server, and
// each Mac checks in here for its settings.
const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const { query }  = require('../db');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const macApp     = require('../services/macApp');

const router = Router();
const admin  = [authenticate, requirePermission('mac_app')];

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
  res.download(macApp.PACKAGE_PATH, 'ClassGuard.pkg', { cacheControl: false });
});

router.get('/manifest.plist', limiter(3000), async (req, res) => {
  const { server_url: serverUrl } = await getConfig();
  if (!macApp.release || !serverUrl) return res.status(404).json({ error: 'The Mac app is not set up yet' });
  res.set('Cache-Control', 'no-cache');
  res.type('application/xml').send(macApp.buildManifest({ serverUrl, ...macApp.release }));
});

// Each Mac's updater asks this at startup and once an hour. It only installs a
// package signed by the developer who signed the updater itself.
router.get('/update', limiter(3000), async (req, res) => {
  const { auto_update: enabled } = await getConfig();
  res.set('Cache-Control', 'no-cache');
  res.json({ version: (enabled && macApp.release?.version) || null });
});

// ---------------------------------------------------------------------------
// POST /check-in — each Mac, once a minute. Reports its status and gets the
// current settings back. The key is shared by every Mac and readable by its
// user, so treat what a Mac reports as a claim, and return nothing secret.
// ---------------------------------------------------------------------------
const text = (v, max = 100) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

router.post('/check-in', limiter(20_000), async (req, res) => {
  const config = await getConfig();
  if (!macApp.keyMatches(req.get('X-ClassGuard-Key'), config.enrollment_key)) {
    return res.status(401).json({ error: 'Unknown enrollment key' });
  }
  const body = req.body || {};
  const serial = text(body.serial_number, 40)?.toUpperCase();
  if (!serial || !/^[A-Z0-9-]+$/.test(serial)) return res.status(400).json({ error: 'serial_number required' });

  await query(
    `INSERT INTO mac_app_devices
       (serial_number, computer_name, console_user, os_version, app_version, screen_recording, has_profile, last_ip, update_error)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (serial_number) DO UPDATE SET
       computer_name = EXCLUDED.computer_name, console_user = EXCLUDED.console_user,
       os_version = EXCLUDED.os_version, app_version = EXCLUDED.app_version,
       screen_recording = EXCLUDED.screen_recording, has_profile = EXCLUDED.has_profile,
       last_ip = EXCLUDED.last_ip, update_error = EXCLUDED.update_error, last_seen_at = NOW()`,
    [serial, text(body.computer_name), text(body.console_user), text(body.os_version, 20), text(body.app_version, 20),
      typeof body.screen_recording === 'boolean' ? body.screen_recording : null, body.has_profile === true, req.ip,
      text(body.update_error, 300)]
  );

  res.json({
    gate_enabled:      config.gate_enabled,
    organization_name: config.organization_name,
    unlock_code_hash:  config.unlock_code_hash,
  });
});

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
router.get('/', ...admin, async (req, res) => {
  const config = await getConfig();
  res.json({
    server_url:        config.server_url,
    organization_name: config.organization_name,
    overrides:         config.overrides,
    gate_enabled:      config.gate_enabled,
    auto_update:       config.auto_update,
    has_unlock_code:   !!config.unlock_code_hash,
    version:           macApp.release?.version || null,
    package_url:       config.server_url && macApp.packageUrl(config.server_url),
    manifest_url:      config.server_url && macApp.manifestUrl(config.server_url),
  });
});

router.put('/', ...admin, async (req, res) => {
  const { server_url, organization_name, gate_enabled, unlock_code, auto_update } = req.body || {};
  const serverUrl = server_url ? macApp.normalizeServerUrl(server_url) : null;
  if (server_url && !serverUrl) return res.status(400).json({ error: 'Enter the server address starting with https://' });
  if (unlock_code && (typeof unlock_code !== 'string' || unlock_code.length < macApp.MIN_UNLOCK_CODE_LENGTH)) {
    return res.status(400).json({ error: `The unlock code needs at least ${macApp.MIN_UNLOCK_CODE_LENGTH} characters` });
  }
  if (auto_update !== undefined && typeof auto_update !== 'boolean') {
    return res.status(400).json({ error: 'auto_update must be true or false' });
  }
  const current = await getConfig();
  const hash = unlock_code ? macApp.hashUnlockCode(unlock_code) : current.unlock_code_hash;
  // Without a code, staff would have no way past the pop-up on an offline Mac.
  if (gate_enabled === true && !hash) {
    return res.status(400).json({ error: 'Choose an unlock code before turning the pop-up on' });
  }
  await query(
    `UPDATE mac_app_config SET server_url = $1, organization_name = $2, gate_enabled = $3,
       unlock_code_hash = $4, auto_update = $5, updated_at = NOW()`,
    [serverUrl, text(organization_name), gate_enabled === true, hash, auto_update ?? current.auto_update]
  );
  res.json({ ok: true });
});

// The profile and the script both carry the enrollment key, so they need a
// signed-in admin.
const sendFile = (build, name, type) => async (req, res) => {
  const config = await getConfig();
  if (!macApp.release) return res.status(409).json({ error: 'This ClassGuard version does not include the Mac app' });
  if (!config.server_url) return res.status(409).json({ error: 'Set the server address first' });
  const content = build({ config, teamId: macApp.release.team_id });
  res.set({ 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
  res.send(content);
};
router.get('/profile', ...admin, sendFile(macApp.buildProfile, 'classguard-mac.mobileconfig', 'application/x-apple-aspen-config'));
router.get('/install-script', ...admin, sendFile(macApp.buildInstallScript, 'install-classguard.sh', 'text/x-shellscript'));

router.get('/devices', ...admin, async (req, res) => {
  const { rows } = await query(
    `SELECT m.*, m.last_seen_at > NOW() - INTERVAL '3 minutes' AS online, i.assigned_user
     FROM mac_app_devices m
     LEFT JOIN LATERAL (
       SELECT assigned_user FROM integration_devices
       WHERE UPPER(serial_number) = m.serial_number AND assigned_user IS NOT NULL
       ORDER BY (source = 'mosyle') DESC LIMIT 1
     ) i ON true
     ORDER BY m.last_seen_at DESC`
  );
  res.json(rows);
});

// For a Mac that has been retired. One that still has the app comes back.
router.delete('/devices/:serial', ...admin, async (req, res) => {
  await query('DELETE FROM mac_app_devices WHERE serial_number = $1', [req.params.serial]);
  res.status(204).end();
});

module.exports = router;
