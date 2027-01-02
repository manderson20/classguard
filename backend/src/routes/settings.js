const express = require('express');
const router  = express.Router();
const { pool }           = require('../db');
const { authenticate }   = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { can } = require('../services/permissions');
const { requireSuperadmin } = require('../middleware/roles');
const { getGoogleConfig } = require('../services/googleSignIn');
const { verifyPassword }  = require('../services/passwordHash');
const config              = require('../config');
const schoolTime          = require('../services/schoolTime');
const screenTimeIdle      = require('../services/screenTimeIdle');
const teacherUtilization  = require('../services/teacherUtilization');
const evidenceRetention   = require('../services/evidenceRetention');
const { SECRET_KEY }      = require('../services/storedSecrets');
const signIns             = require('../services/signIns');
const slidesPanel         = require('../services/slidesPanel');
const usageRetention      = require('../services/usageRetention');
const historyRetention    = require('../services/historyRetention');
const { hasControl, isServerList } = require('../services/hostConfig');

const auth = [authenticate, requirePermission('settings')];

// Keys that admins are allowed to read/write via this endpoint
const ALLOWED_KEYS = new Set([
  'google_client_id', 'google_client_secret', 'google_redirect_uri',
  'google_workspace_domain', 'google_customer_id',
  // Service account for Admin SDK directory/device sync (Integrations >
  // Google Workspace > Service Account) — a third, distinct Google
  // credential from google_client_id/secret above (Web app OAuth, SSO login)
  // and extension_oauth_client_id below (Chrome Extension OAuth, chrome.identity).
  'google_service_account_json', 'google_superadmin_email',
  // Chrome extension build config (Integrations > Chrome Extension) — a
  // separate OAuth client from google_client_id above: chrome.identity
  // requires an "Chrome Extension"-type client tied to the extension's ID,
  // not the "Web application"-type client used for admin/teacher SSO login.
  'extension_oauth_client_id', 'extension_public_url',
  'default_policy_id', 'blocklist_sync_cron',
  'last_google_sync', 'google_ous', 'google_ou_role_rules',
  // Zabbix agent auto-install — when set, every node's minutely
  // sync-zabbix-agent.sh installs/points zabbix-agent2 at this address.
  'zabbix_server_address',
  // Scheduled config backups (Backup & Restore page). The passphrase lives
  // here so unattended runs can encrypt at all — same trust model as the
  // other credentials in this list; the backup files themselves are
  // superadmin-only (see routes/backup.js).
  'backup_schedule', 'backup_schedule_time', 'backup_schedule_day',
  'backup_retention_count', 'backup_passphrase', 'backup_classpulse_videos',
  // Integrations
  'zammad_url', 'zammad_token',
  // mosyle_email/password: Mosyle Manager's token-only auth is deprecated;
  // an admin login is required for the JWT /login exchange (see services/mosyle.js).
  'mosyle_access_token', 'mosyle_email', 'mosyle_password',
  'snipeit_url', 'snipeit_token', 'snipeit_client_id', 'snipeit_client_secret', 'snipeit_mac_fields',
  'last_mosyle_sync', 'last_snipeit_sync', 'last_zammad_sync',
  // AD/LDAP
  'ldap_url', 'ldap_bind_dn', 'ldap_bind_password', 'ldap_base_dn', 'ldap_user_filter',
  // AI classification
  'ai_provider', 'ai_api_key', 'ai_model', 'ai_base_url',
  // YouTube Data API
  'youtube_api_key',
  // Block page branding
  'blockpage_school_name', 'blockpage_logo', 'blockpage_message',
  'blockpage_contact_email', 'blockpage_primary_color',
  // Unblock requests & override codes
  'unblock_requests_who', 'override_codes_enabled',
  // Zabbix
  'zabbix_metrics_token',
  // Public wiki base URL — the Help Center links each article out to its
  // wiki page; override for a fork/self-host (default is the ClassGuard repo).
  'wiki_base_url',
  // Roster sync
  'last_classroom_sync',
  // RADIUS / Google Secure LDAP
  'ldap_google_enabled', 'ldap_client_cert_path', 'ldap_client_key_path',
  'ldap_base_dn', 'ldap_google_domain',
  'radius_default_nas_secret',
  // System Updates page — OPTIONAL. The check-for-update flow reads
  // VERSION/CHANGELOG from GitHub's Contents API, which works unauthenticated
  // while the repo is public (the current state). A token is only needed if
  // the repo is made private (a private repo's Contents API 404s unauthenticated,
  // indistinguishable from "doesn't exist"); it also raises the GitHub API rate
  // limit from 60 to 5000 req/hr, irrelevant for a manual check. Left in place
  // as a zero-cost fallback — ha.js uses it only when set.
  'github_update_token',
  // Mail relay connection (Settings > Communications) — reusable
  // infrastructure for any feature that sends email. Who actually receives
  // a safety alert (safety_alert_emails) is a separate, narrower-permissioned
  // concern — see /safety-alert-recipients below.
  'smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_password', 'smtp_from',
  // First-time setup wizard — tracks whether the guided onboarding flow has
  // been completed so superadmins aren't redirected to it on every login.
  'setup_wizard_complete',
  // Zammad ticket routing — JSON map of event type → { group, priority, auto_create }
  'zammad_routing_rules',
]);

// Passwords, tokens and keys: only super admins see them. Others who may change
// settings can replace one. backup_passphrase opens the backup files, so it's one
// of these. The token for Zabbix has to be copied to Zabbix, and only reads metrics.
const HIDDEN = '********';
const maySee = (user, key) => user.role === 'superadmin' || (key === 'zabbix_metrics_token' && can(user, 'settings.edit'));
// A kept password is sent to these addresses, so pointing one somewhere else would
// hand it over. Whoever can't see the password enters it again.
const SENT_TO = {
  smtp_host: ['smtp_password'], ldap_url: ['ldap_bind_password'], zammad_url: ['zammad_token'],
  snipeit_url: ['snipeit_token', 'snipeit_client_secret'], ai_base_url: ['ai_api_key'],
};

// Deciding which account type a Google OU gets is assigning roles, so it takes
// a super admin like every other way of doing that.
const SUPERADMIN_KEYS = new Set(['google_ou_role_rules']);

// GET /api/v1/settings  — returns all allowed settings as a key→value object
router.get('/', ...auth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT key, value FROM settings WHERE key = ANY($1::text[])`,
      [[...ALLOWED_KEYS]]
    );
    const result = Object.fromEntries(rows.map(r => [
      r.key,
      r.value && SECRET_KEY.test(r.key) && !maySee(req.user, r.key) ? HIDDEN : r.value,
    ]));
    // Also surface the app version
    result.version = config.version;
    res.json(result);
  } catch (err) {
    console.error('[settings] GET error:', err);
    res.status(500).json({ error: 'Failed to load settings' });
  }
});

// PUT /api/v1/settings  — upsert one or more settings keys
// Body: { key: value, ... }  (only ALLOWED_KEYS are accepted)
router.put('/', ...auth, async (req, res) => {
  const sent = Object.entries(req.body).filter(([k]) => ALLOWED_KEYS.has(k));
  // A form sends back what it was shown. That isn't a new password.
  const updates = sent.filter(([k, v]) => !(SECRET_KEY.test(k) && v === HIDDEN));

  if (!updates.length && sent.length) return res.json({ saved: [] });
  if (!updates.length) {
    return res.status(400).json({ error: 'No valid settings keys provided' });
  }
  if (req.user.role !== 'superadmin' && updates.some(([k]) => SUPERADMIN_KEYS.has(k))) {
    return res.status(403).json({ error: 'Only a super admin can change which roles Google OUs get' });
  }
  // Both are written to files on the server itself.
  const typed = Object.fromEntries(updates);
  if (typed.zabbix_server_address && !isServerList(typed.zabbix_server_address)) {
    return res.status(400).json({ error: "Enter the Zabbix server's name or address, such as zabbix.school.org or 10.0.0.5" });
  }
  if (updates.some(([k, v]) => SECRET_KEY.test(k) && String(v ?? '').startsWith(HIDDEN))) {
    return res.status(400).json({ error: 'Clear the hidden password or key first, then enter the whole new one' });
  }
  const moved = Object.keys(SENT_TO).filter(k => k in typed);
  if (moved.length && req.user.role !== 'superadmin') {
    const { rows } = await pool.query('SELECT key, value FROM settings WHERE key = ANY($1)', [[...moved, ...moved.flatMap(k => SENT_TO[k])]]);
    const now = Object.fromEntries(rows.map(r => [r.key, r.value || '']));
    if (moved.some(k => String(typed[k] ?? '') !== (now[k] || '') && SENT_TO[k].some(s => now[s] && !(s in typed)))) {
      return res.status(400).json({ error: 'This address is new, so enter its password or key again' });
    }
  }
  if (hasControl(typed.radius_default_nas_secret)) {
    return res.status(400).json({ error: "The default NAS secret can't have line breaks" });
  }

  try {
    for (const [key, value] of updates) {
      await pool.query(
        `INSERT INTO settings (key, value, updated_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [key, value == null ? null : String(value)]
      );
    }
    res.json({ saved: updates.map(([k]) => k) });
  } catch (err) {
    console.error('[settings] PUT error:', err);
    res.status(500).json({ error: 'Failed to save settings' });
  }
});

// safety_alert_emails is governed by its own 'safety_alerts' permission
// (Safety Alerts > Alerting), not the blanket 'settings' permission that
// guards everything else in this file — it's an application-level decision
// (who should know about a safety event), not core server config, and a
// custom role can be granted one without the other. Reusing PUT/GET /
// for this one key would mean a safety_alerts-only user could read/write
// every other key here too (Google credentials, LDAP passwords, ...), so
// it gets a narrow, dedicated pair of routes instead.
const safetyAlertsAuth = [authenticate, requirePermission('safety_alerts')];

router.get('/safety-alert-recipients', ...safetyAlertsAuth, async (req, res) => {
  const { rows } = await pool.query(`SELECT value FROM settings WHERE key = 'safety_alert_emails'`);
  res.json({ safety_alert_emails: rows[0]?.value || '' });
});

router.put('/safety-alert-recipients', ...safetyAlertsAuth, async (req, res) => {
  const { safety_alert_emails } = req.body;
  if (safety_alert_emails === undefined) return res.status(400).json({ error: 'safety_alert_emails required' });
  await pool.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ('safety_alert_emails', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [String(safety_alert_emails)]
  );
  res.json({ saved: ['safety_alert_emails'] });
});

// Active-hours window for Filter Bypass detection (services/
// filterBypassDetection.js) — same permission as the recipients above,
// same reasoning: this gates a safety-alerting behavior, not core server
// config, so it shouldn't ride on the blanket 'settings' permission.
const FILTER_BYPASS_KEYS = ['filter_bypass_active_start', 'filter_bypass_active_end', 'filter_bypass_active_days'];

router.get('/filter-bypass-hours', ...safetyAlertsAuth, async (req, res) => {
  const { rows } = await pool.query(`SELECT key, value FROM settings WHERE key = ANY($1)`, [FILTER_BYPASS_KEYS]);
  const cfg = Object.fromEntries(rows.map(r => [r.key, r.value]));
  res.json({
    start: cfg.filter_bypass_active_start || '07:00',
    end:   cfg.filter_bypass_active_end   || '16:00',
    days:  cfg.filter_bypass_active_days  || '1,2,3,4,5',
  });
});

router.put('/filter-bypass-hours', ...safetyAlertsAuth, async (req, res) => {
  const { start, end, days } = req.body;
  if (!start || !end || !days) return res.status(400).json({ error: 'start, end, and days are all required' });
  for (const [key, value] of [
    ['filter_bypass_active_start', start],
    ['filter_bypass_active_end', end],
    ['filter_bypass_active_days', days],
  ]) {
    await pool.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, String(value)]
    );
  }
  res.json({ saved: FILTER_BYPASS_KEYS });
});

// The school's time zone. Pages where someone sets a time of day show it too, so
// anyone who may open one of those can read it. Changing it takes Settings.
router.get('/time-zone', authenticate, requirePermission('settings.view', 'bell_schedule.view', 'safety_alerts.view', 'backup_export.edit'), async (req, res) => {
  const { rows } = await pool.query(`SELECT value FROM settings WHERE key = 'time_zone'`);
  const zone = await schoolTime.getTimeZone();
  res.json({ time_zone: zone, chosen: rows[0]?.value === zone });
});

router.put('/time-zone', ...auth, async (req, res) => {
  const zone = req.body.time_zone;
  if (!(await schoolTime.isTimeZone(zone))) return res.status(400).json({ error: 'Choose a time zone from the list' });
  await pool.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ('time_zone', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [zone]
  );
  await schoolTime.getTimeZone();
  // ClassGuard Usage covers 30 days, worked out with the old time zone.
  teacherUtilization.recomputeLast(30).catch(err => console.error('[settings] device activity recompute error:', err.message));
  res.json({ time_zone: zone, chosen: true });
});

// How long screen time and Mac app use are kept. Not one of ALLOWED_KEYS,
// because a wrong value could delete history.
router.get('/usage-retention', ...auth, async (req, res) => {
  res.json(await usageRetention.get());
});

router.put('/usage-retention', ...auth, async (req, res) => {
  const days = req.body.keep_days;
  if (!usageRetention.CHOICES.includes(days)) return res.status(400).json({ error: 'Choose a time from the list' });
  await usageRetention.set(days, req.user);
  res.json(await usageRetention.get());
});

// How long screenshots and chat files are kept. Same rule about ALLOWED_KEYS.
router.get('/evidence-retention', ...auth, async (req, res) => {
  res.json(await evidenceRetention.get());
});

router.put('/evidence-retention', ...auth, async (req, res) => {
  const days = req.body.keep_days;
  if (!evidenceRetention.CHOICES.includes(days)) return res.status(400).json({ error: 'Choose a time from the list' });
  await evidenceRetention.set(days, req.user);
  res.json(await evidenceRetention.get());
});

// How long browsing history and website lookups are kept, and the disk space that
// takes. Same rule about ALLOWED_KEYS.
const historyAnswer = async () => ({ ...await historyRetention.get(), storage: await historyRetention.storage() });

router.get('/history-retention', ...auth, async (req, res) => {
  res.json(await historyAnswer());
});

router.put('/history-retention', ...auth, async (req, res) => {
  const days = req.body?.keep_days;
  if (!historyRetention.CHOICES.includes(days)) return res.status(400).json({ error: 'Choose a time from the list' });
  await historyRetention.set(days, req.user);
  res.json(await historyAnswer());
});

// Password sign-in for everyone who has one, or for the emergency account only.
const superadminOnly = [authenticate, requireSuperadmin];
async function passwordSignIn() {
  const { rows } = await pool.query(
    `SELECT id, full_name, email FROM users WHERE role = 'superadmin' AND is_active AND password_hash IS NOT NULL ORDER BY full_name`);
  const { rows: [{ count }] } = await pool.query('SELECT COUNT(*)::int AS count FROM users WHERE is_active AND password_hash IS NOT NULL');
  const google = await getGoogleConfig();
  return {
    only: await signIns.emergencyAccount(), choices: rows, with_password: count,
    google: !!(google.clientId && google.clientSecret && google.redirectUri),
  };
}
router.get('/password-sign-in', ...superadminOnly, async (req, res) => res.json(await passwordSignIn()));

// body: { account_id, password } to limit it, or { account_id: null }. The
// password proves that the one way left without Google works.
router.put('/password-sign-in', ...superadminOnly, async (req, res) => {
  const { account_id: id, password } = req.body || {};
  if (id) {
    const now = await passwordSignIn();
    if (!now.google) return res.status(409).json({ error: 'Set up Google sign-in first. Without it, nobody else could sign in.' });
    const { rows: [account] } = await pool.query(
      `SELECT password_hash FROM users WHERE id::text = $1 AND role = 'superadmin' AND is_active AND password_hash IS NOT NULL`, [String(id)]);
    if (!account) return res.status(400).json({ error: 'Choose a super admin who has a password' });
    if (!verifyPassword(String(password || ''), account.password_hash)) {
      return res.status(400).json({ error: "That isn't the password of this account" });
    }
  }
  await signIns.setEmergencyAccount(id || null, req.user.userId);
  res.json(await passwordSignIn());
});

// How long without a touch still counts as screen time.
const idleAnswer = async () => ({ minutes: await screenTimeIdle.getIdleMinutes(), choices: screenTimeIdle.CHOICES });

router.get('/screen-time-idle', ...auth, async (req, res) => res.json(await idleAnswer()));

router.put('/screen-time-idle', ...auth, async (req, res) => {
  const { minutes } = req.body || {};
  if (!screenTimeIdle.CHOICES.includes(minutes)) return res.status(400).json({ error: 'Choose a time from the list' });
  await screenTimeIdle.setIdleMinutes(minutes, req.user);
  res.json(await idleAnswer());
});

// POST /api/v1/settings/smtp/test — sends a real test email to an address
// the admin types in, so the mail relay itself can be verified right after
// configuring it, independent of any feature's recipient list (Safety
// Alerts has its own separate test against safety_alert_emails below).
router.post('/smtp/test', ...auth, async (req, res) => {
  const { to } = req.body;
  if (!to?.trim()) return res.status(400).json({ error: 'to address is required' });

  const { sendMail } = require('../services/mailer');
  try {
    const result = await sendMail({
      to: to.trim(),
      subject: '[ClassHawk] Test email',
      text: 'This is a test email from ClassHawk. If you received this, the mail server is configured correctly.',
    });
    if (!result.sent) return res.status(400).json({ error: result.reason });
    res.json({ ok: true, sentTo: to.trim() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/v1/settings/safety-alerts/test — sends a real test email to
// the configured safety_alert_emails list, so an admin can confirm SMTP
// works before relying on it for a real self-harm/violence alert.
router.post('/safety-alerts/test', ...safetyAlertsAuth, async (req, res) => {
  const { sendMail, getSmtpSettings } = require('../services/mailer');
  const cfg = await getSmtpSettings();
  const recipients = (cfg.safety_alert_emails || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!recipients.length) return res.status(400).json({ error: 'No safety_alert_emails configured' });

  try {
    const result = await sendMail({
      to: recipients.join(','),
      subject: '[ClassHawk] Test safety alert',
      text: 'This is a test of the ClassHawk safety alert email. If you received this, delivery is working correctly.',
    });
    if (!result.sent) return res.status(400).json({ error: result.reason });
    res.json({ ok: true, sentTo: recipients });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// ClassPulse admin config — gated by the 'classpulse' permission rather than
// the blanket 'settings' permission so that a custom role can administer
// ClassPulse without gaining write access to Google credentials, SMTP, etc.
// ---------------------------------------------------------------------------
const CLASSPULSE_KEYS = [
  'classpulse_response_retention_days',
  'classpulse_lesson_sharing',
  'classpulse_drawing_enabled',
  'classpulse_vimeo_allowed',
  'classpulse_video_max_mb',
];
const classpulseAuth = [authenticate, requirePermission('classpulse')];

router.get('/classpulse-admin', ...classpulseAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT key, value FROM settings WHERE key = ANY($1::text[])`,
      [CLASSPULSE_KEYS]
    );
    res.json(Object.fromEntries(rows.map(r => [r.key, r.value])));
  } catch (err) {
    console.error('[settings] classpulse GET error:', err);
    res.status(500).json({ error: 'Failed to load WingBeat settings' });
  }
});

// The files and address for setting up the panel in Google Slides
router.get('/slides-panel', ...classpulseAuth, async (req, res) => {
  try { res.json(await slidesPanel.files()); } catch (err) {
    console.error('[settings] slides panel error:', err);
    res.status(500).json({ error: 'The files couldn’t be made' });
  }
});

router.put('/classpulse-admin', ...classpulseAuth, async (req, res) => {
  const updates = Object.entries(req.body).filter(([k]) => CLASSPULSE_KEYS.includes(k));
  if (!updates.length) return res.status(400).json({ error: 'No valid WingBeat settings keys provided' });

  try {
    for (const [key, value] of updates) {
      await pool.query(
        `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [key, value == null ? null : String(value)]
      );
    }
    res.json({ saved: updates.map(([k]) => k) });
  } catch (err) {
    console.error('[settings] classpulse PUT error:', err);
    res.status(500).json({ error: 'Failed to save WingBeat settings' });
  }
});

module.exports = router;
