// Backend routes called exclusively by the ClassGuard Chrome extension.

const { Router }          = require('express');
const rateLimit           = require('express-rate-limit');
const crypto              = require('crypto');
const fs                  = require('fs');
const path                = require('path');
const config              = require('../config');
const { query, pool }     = require('../db');
const { publicUrl } = require('../services/publicUrl');
const siteMove = require('../services/siteMove');
const redis               = require('../redis');
const { authenticate }    = require('../middleware/auth');
const { requireSuperadmin }  = require('../middleware/roles');
const { can } = require('../services/permissions');
const { Allowance, roomOnDisk, firstAlert, forgetAlert } = require('../services/fairUse');
const places = require('../services/places');
const { requirePermission } = require('../middleware/permissions');
const deviceProtection = require('../services/deviceProtection');
const unblockNotices = require('../services/unblockNotices');
const staffFilter = require('../services/staffFilter');
const { resolvePolicy, getActiveLessonSessionId } = require('../services/policyResolver');
const { teacherOwnsStudent } = require('../services/teacherRoster');
const { reachesStudents } = require('../services/classReach');
const liveClass = require('../services/liveClass');
const { NEVER_LOCKED_ERROR, includesNeverLocked } = require('../services/neverLocked');
const { logDeviceView }   = require('../services/deviceViewAudit');
const { getCategoryForDomain } = require('../services/categoryLookup');
const { computeRiskScore } = require('../services/riskScoring');
const { sendSafetyAlert } = require('../services/mailer');
const events              = require('../events');
const zammad              = require('../services/zammad');
const aiChats             = require('../services/aiChats');
const concerns            = require('../services/concerns');
const alertHistory        = require('../services/alertHistory');
const { WAITING }         = require('../services/concernFollowUp');
const { forChrome, isOn } = require('../services/dryRun');
const { locationOf } = require('../services/studentLocation');
const passiveMode         = require('../services/passiveMode');
const siteReview          = require('../services/siteReview');
const staffCodes          = require('../services/staffCodes');
const screenTime          = require('../services/screenTime');
const screenTimeIdle      = require('../services/screenTimeIdle');
const { lockerName }      = require('../services/screenLock');
const { googleAddress }   = require('../services/peopleSync');
const { tokenFor } = require('../services/signIns');
const { getGoogleConfig, refusal, isOurClient, readAccessToken } = require('../services/googleSignIn');
const extensionKey = require('../services/extensionKey');

// Categories worth a proactive look even with no flagged text on the page
// (e.g. an image-heavy page, or a slur/keyword the page renders as an image
// rather than text) — anything domain/category-blocking alone wouldn't
// catch because the page loaded successfully despite being risky.
const HIGH_RISK_CATEGORIES = new Set([
  'self_harm', 'violence', 'weapons', 'hate_speech', 'drugs_alcohol', 'adult', 'phishing', 'malware', 'gambling',
]);
const PROACTIVE_SAME_URL_THROTTLE_MS = 15 * 60 * 1000;

// Screenshot storage directory (inside the Docker app-logs volume or local path)
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || path.join(__dirname, '../../screenshots');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const router     = Router();

// The extension can be installed for staff too, and older ones send everything they
// see. What a page shows, its address and pictures of it are only kept of students.
// Anyone else gets this answer, and nothing is saved or passed on.
const ofStudents = (answer) => (req, res, next) => (req.user.role === 'student' ? next() : res.json(answer));

// ---------------------------------------------------------------------------
// POST /api/v1/extension/auth
// Exchange a Google OAuth access token (from chrome.identity.getAuthToken) for
// a ClassGuard JWT.  The extension cannot do a full code-flow OAuth because it
// runs in a service worker; chrome.identity gives us an access token directly.
// ---------------------------------------------------------------------------
// A whole school can come from one public address.
const signInLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 30_000, standardHeaders: true, legacyHeaders: false });
router.post('/auth', signInLimit, async (req, res) => {
  const { access_token } = req.body;
  if (!access_token || typeof access_token !== 'string') return res.status(400).json({ error: 'access_token required' });

  const google = await getGoogleConfig();
  let token;
  try {
    token = await readAccessToken(access_token);
  } catch {
    return res.status(401).json({ error: 'Google token validation failed' });
  }

  if (!token.clientIds.length || !token.clientIds.every(id => isOurClient(id, google))) {
    // Shown under Integrations > Chrome Extension, in case it's the school's own extension.
    console.warn('[extension] sign-in refused, the Google token was made for another app:', JSON.stringify(token.clientIds).slice(0, 300));
    redis.set('extension:refused-client', JSON.stringify({ client_id: String(token.clientIds[0] || '').slice(0, 200), at: new Date().toISOString() }), 'EX', 7 * 86400).catch(() => {});
    return res.status(403).json({ error: "This Google sign-in wasn't made for ClassHawk's extension" });
  }
  const refused = await refusal(token.profile, google.workspaceDomain, { extension: true });
  if (refused) return res.status(403).json({ error: refused });

  const { sub: googleId, email, name: fullName, given_name: givenName, picture: photoUrl } = token.profile;

  // Upsert user (extension users are always students unless already assigned another role)
  const { email: savedEmail } = await googleAddress(googleId, email);
  const { rows } = await query(
    `INSERT INTO users (google_id, email, full_name, given_name, photo_url, role, last_synced_at)
     VALUES ($1,$2,$3,$4,$5,'student',NOW())
     ON CONFLICT (email) DO UPDATE SET
       google_id      = EXCLUDED.google_id,
       full_name      = EXCLUDED.full_name,
       given_name     = EXCLUDED.given_name,
       photo_url      = EXCLUDED.photo_url,
       last_synced_at = NOW(),
       last_login_at  = NOW(),
       updated_at     = NOW()
     RETURNING *`,
    [googleId, savedEmail, fullName, givenName, photoUrl]
  );

  const user = rows[0];
  if (!user.is_active) return res.status(403).json({ error: 'Account is deactivated' });

  const session = tokenFor(user);

  return res.json({
    token: session,
    user: {
      id:       user.id,
      email:    user.email,
      name:     user.full_name,
      role:     user.role,
      photoUrl: user.photo_url,
    },
  });
});

// ---------------------------------------------------------------------------
// Device identity helpers — the extension itself can't read the host's MAC
// address (no web API exposes that), but the same machine's MAC is already
// known on our side via DHCP (ip_addresses.mac_address, kept current by
// dhcpLeaseIpamSync.js for leases and dhcpIpamSync.js for reservations). So
// rather than trust IP alone — which changes every time a laptop moves
// between buildings/subnets — we resolve "which physical device is at this
// IP right now" via DHCP and key the devices table on that MAC
// (device_identifier), falling back to a per-student best-guess row only
// when no DHCP record exists yet for the IP (e.g. a brand new lease DHCP
// hasn't synced into IPAM yet, or a network we don't manage DHCP for).
// ---------------------------------------------------------------------------
async function resolveMacForIp(ip) {
  const { rows } = await query(
    `SELECT mac_address FROM ip_addresses WHERE ip = $1 AND mac_address IS NOT NULL`,
    [ip]
  );
  return rows[0]?.mac_address || null;
}

// Registers/refreshes the device→student mapping and returns the resolved
// devices.id (or null if no MAC could be resolved for this IP yet).
async function registerDevice(studentId, ip) {
  const mac = await resolveMacForIp(ip).catch(() => null);

  if (mac) {
    const { rows } = await query(
      `INSERT INTO devices (device_identifier, current_user_id, last_ip, last_seen_at)
       VALUES ($1,$2,$3,NOW())
       ON CONFLICT (device_identifier) DO UPDATE SET
         current_user_id = EXCLUDED.current_user_id,
         last_ip          = EXCLUDED.last_ip,
         last_seen_at      = NOW()
       RETURNING id`,
      [mac, studentId, ip]
    );
    return rows[0]?.id || null;
  }

  // No DHCP record for this IP (yet) — best-effort fallback so the audit
  // trail and "last seen" data isn't lost, just not MAC-identified. Scoped to
  // the same (student, ip) pair so a transient DHCP lookup miss for an
  // already-MAC-identified device never spawns a duplicate unidentified row.
  const { rowCount } = await query(
    `UPDATE devices SET last_seen_at = NOW() WHERE current_user_id = $1 AND device_identifier IS NULL AND last_ip = $2`,
    [studentId, ip]
  );
  if (rowCount === 0) {
    await query(
      `INSERT INTO devices (current_user_id, last_ip, last_seen_at) VALUES ($1,$2,NOW())`,
      [studentId, ip]
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// POST /api/v1/extension/register
// Registers the device's IP address → student mapping so the DNS engine can
// look up the student's policy from an IP address, and (when DHCP knows the
// MAC at this IP) which physical device — see registerDevice() above.
// ---------------------------------------------------------------------------
router.post('/register', authenticate, async (req, res) => {
  const studentId = req.user.userId;
  const ip        = req.ip || req.socket.remoteAddress;

  const deviceId = await registerDevice(studentId, ip).catch(() => null);
  // Store in Redis so the DNS engine can find it; TTL = 8h (matches JWT)
  await redis.set(`device:${ip}`, JSON.stringify({ studentId, deviceId, at: Date.now() }), 'EX', 8 * 60 * 60);

  res.json({ ok: true, ip });
});

// ---------------------------------------------------------------------------
// POST /api/v1/extension/heartbeat
// Periodic liveness signal from the extension (~every 30 s).
// Also re-registers the IP → student mapping so it doesn't expire.
// Body: { socket?, screen_time?, device_id?, extension_version? }
// ---------------------------------------------------------------------------
router.post('/heartbeat', authenticate, async (req, res) => {
  const studentId  = req.user.userId;
  const ip         = req.ip || req.socket.remoteAddress;
  const idleState  = req.body.idle_state;

  const deviceId = await registerDevice(studentId, ip).catch(() => null);
  liveClass.online(studentId).catch(() => {});
  // Refresh IP → student mapping
  await redis.set(`device:${ip}`, JSON.stringify({ studentId, deviceId, at: Date.now() }), 'EX', 8 * 60 * 60);

  deviceProtection.sawChromebook({ deviceId: req.body.device_id, version: req.body.extension_version, userId: studentId })
    .catch(err => console.error('[device-protection]', err.message));

  if (idleState && req.user.role === 'student') {
    recordScreenTimeHeartbeat(studentId, deviceId, idleState).catch(
      err => console.error('[screen-time]', err.message)
    );
  }

  // Left out of the answer when it couldn't be saved, so Chrome sends it again.
  const recordScreenTime = req.body.screen_time
    ? await screenTime.recordFromChrome(req.user, deviceId, req.body.screen_time).catch(
      err => console.error('[screen-time]', err.message))
    : undefined;

  // Tells the extension whether to read AI chats for this person. Anything
  // going wrong here means no.
  const recordAiChats = await aiChats.isRecording(req.user.role).catch(() => false);
  const checkConcerns = await concerns.appliesTo(req.user).catch(() => undefined);
  res.json({
    // Which rules to check with (GET /concern-rules), or null. Left out when it
    // couldn't be read: Chrome goes on with what it had.
    concern_rules: checkConcerns === undefined ? undefined : checkConcerns ? (await concerns.rules()).version : null,
    ok: true, record_ai_chats: recordAiChats, record_screen_time: recordScreenTime,
    addresses: await siteMove.forDevices().catch(() => undefined),
    unblock_answers: await (req.user.role === 'student' ? unblockNotices : staffFilter).answersFor(studentId).catch(() => []),
    // Left out when it couldn't be read: Chrome goes on with what it had.
    screen_time_idle_minutes: await screenTimeIdle.getIdleMinutes().catch(() => undefined),
  });
});

// ---------------------------------------------------------------------------
// POST /api/v1/extension/ai-chat
// One prompt and its reply from an AI website (chrome-extension/src/content/
// ai-chat.js). Checked against the switches again here, because a device can
// be up to a heartbeat behind.
// ---------------------------------------------------------------------------
router.post('/ai-chat', authenticate, async (req, res) => {
  if (!req.user.userId || !(await aiChats.isRecording(req.user.role))) return res.json({ recorded: false });
  try {
    await aiChats.recordTurn(req.user.userId, req.user.role, req.body);
  } catch (err) {
    if (err instanceof aiChats.BadTurn) return res.status(400).json({ error: err.message });
    throw err;
  }
  res.json({ recorded: true });
});

// ---------------------------------------------------------------------------
// Signs of self-harm in what a student types or searches for (services/concerns.js).
// GET  /api/v1/extension/concern-rules   the rules, checked on the device
// POST /api/v1/extension/concern         a passage that met one
//   Body: { source, text, url, title? }  Answer: { id, picture }
// ---------------------------------------------------------------------------
router.get('/concern-rules', authenticate, async (req, res) => {
  res.json(await concerns.appliesTo(req.user) ? await concerns.rules() : { version: null, rules: [] });
});

// About what a student who keeps typing such things causes in a busy hour.
const concernPosts = new Allowance({ burst: 120, perSecond: 0.1 });
router.post('/concern', authenticate, async (req, res) => {
  if (!req.user.userId || !(await concerns.appliesTo(req.user))) return res.json({ id: null, picture: false });
  if (!concernPosts.take(req.user.userId)) return res.status(429).json({ error: 'That was a lot at once.' });
  try {
    const kept = await concerns.record(req.user.userId, req.body);
    // The student's device isn't told how serious it is.
    res.json({ id: kept?.id || null, picture: !!kept?.picture, message: kept?.message || undefined });
  } catch (err) {
    if (err instanceof concerns.BadConcern) return res.status(400).json({ error: err.message });
    throw err;
  }
});

// ---------------------------------------------------------------------------
// Screen time from an extension older than 0.0.35, until it has updated itself.
// Stitches consecutive 'active' heartbeats (every 30s, see
// chrome-extension's ALARM_HEARTBEAT) into continuous intervals rather than
// storing one row per heartbeat. 'idle'/'locked' closes the open interval;
// a gap bigger than SCREEN_TIME_GAP_THRESHOLD_MS (e.g. the laptop was
// suspended and missed several beats) closes the stale interval at its
// last known heartbeat instead of counting the dead gap as active time.
// Pure recording — no limits/enforcement, per explicit design decision.
// ---------------------------------------------------------------------------
const SCREEN_TIME_GAP_THRESHOLD_MS = 90 * 1000; // ~1 missed 30s beat of tolerance

async function recordScreenTimeHeartbeat(studentId, deviceId, idleState) {
  const isActive = idleState === 'active';
  const now = new Date();

  const { rows } = await query(
    `SELECT id, last_heartbeat_at FROM screen_time_intervals
     WHERE student_id = $1 AND ${deviceId ? 'device_id = $2' : 'device_id IS NULL'} AND ended_at IS NULL
     LIMIT 1`,
    deviceId ? [studentId, deviceId] : [studentId]
  );
  const open = rows[0];

  if (!open) {
    if (isActive) {
      await query(
        `INSERT INTO screen_time_intervals (student_id, device_id, started_at, last_heartbeat_at) VALUES ($1,$2,$3,$3)`,
        [studentId, deviceId, now]
      );
    }
    return;
  }

  const gapMs = now - new Date(open.last_heartbeat_at);
  if (gapMs > SCREEN_TIME_GAP_THRESHOLD_MS) {
    await query(`UPDATE screen_time_intervals SET ended_at = last_heartbeat_at WHERE id = $1`, [open.id]);
    if (isActive) {
      await query(
        `INSERT INTO screen_time_intervals (student_id, device_id, started_at, last_heartbeat_at) VALUES ($1,$2,$3,$3)`,
        [studentId, deviceId, now]
      );
    }
    return;
  }

  if (isActive) {
    await query(`UPDATE screen_time_intervals SET last_heartbeat_at = $2 WHERE id = $1`, [open.id, now]);
  } else {
    await query(`UPDATE screen_time_intervals SET ended_at = $2 WHERE id = $1`, [open.id, now]);
  }
}

// ---------------------------------------------------------------------------
// POST /api/v1/extension/lockdown/:sessionId/event
// Fire-and-forget escape-attempt log from a student's extension during an
// lockdown test. The extension brings the student back where it can, so this is
// for the teacher to see. One from while the network was off arrives later, with
// the time it happened, possibly after the test ended.
// Body: { event_type, detail?, occurred_at? }
// ---------------------------------------------------------------------------
router.post('/lockdown/:sessionId/event', authenticate, async (req, res) => {
  const { sessionId } = req.params;
  const { event_type, detail = null } = req.body;
  const VALID_TYPES = ['new_tab', 'new_window', 'tab_switch', 'tab_closed', 'focus_loss', 'left_page', 'fullscreen_exit'];
  if (!VALID_TYPES.includes(event_type)) {
    return res.status(400).json({ error: 'invalid event_type' });
  }

  const at = Date.parse(req.body.occurred_at);
  const occurredAt = new Date(Math.min(Number.isNaN(at) ? Date.now() : at, Date.now()));
  // A few minutes of room, as the device's clock can be off.
  const { rows } = await query(
    `SELECT student_id, class_id, status FROM lockdown_sessions
     WHERE id = $1 AND student_id = $2
       AND (status = 'active' OR $3::timestamptz BETWEEN started_at - INTERVAL '5 minutes' AND ended_at + INTERVAL '5 minutes')`,
    [sessionId, req.user.userId, occurredAt]
  );
  if (!rows[0]) return res.status(404).json({ error: 'No session found for this student at that time' });

  await query(
    `INSERT INTO lockdown_events (lockdown_session_id, event_type, detail, occurred_at) VALUES ($1,$2,$3,$4)`,
    [sessionId, event_type, typeof detail === 'string' ? detail.slice(0, 500) : null, occurredAt]
  );
  if (rows[0].status !== 'active') return res.json({ ok: true });

  events.emit('lockdown:event', {
    studentId: rows[0].student_id,
    classId:   rows[0].class_id,
    sessionId,
    eventType: event_type,
    detail,
  });

  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// POST /api/v1/extension/tab-event
// Reports a student's browser navigation to the backend.
// Teachers can see this in real-time via the dashboard (Phase 6).
// Body: { url, title, is_direct_ip?, blocked?, block_reason? }
//
// blocked with a block_reason comes from the block page (pages/blocked.js):
// Chrome stopped the page itself, so it never opened and DNS never saw it.
//
// is_direct_ip/blocked come from the extension's own webNavigation listener
// (chrome-extension/src/lib/directIp.js) for navigations straight to a
// literal IP address — dns-engine structurally never sees these (no DNS
// query happens), so there's no dns_logs row to look up; the extension
// already knows whether its own policy.block_direct_ip would block it,
// since it computed that from the exact same cached policy DNR enforcement
// uses, so it's passed through directly instead of re-derived here.
// ---------------------------------------------------------------------------
const BLOCK_PAGE_REASONS = { lesson: 'lesson_mode', penalty: 'penalty_box', lockdown: 'lockdown', 'google-lens': 'google_lens' };
router.post('/tab-event', authenticate, ofStudents({ ok: true, requestScreenshot: false, inActiveLesson: false }), async (req, res) => {
  const { url, title = '', event = 'navigation', is_direct_ip = false, blocked = false, block_reason: chromeReason } = req.body;
  if (!url) return res.status(400).json({ error: 'url required' });

  const studentId = req.user.userId;
  const ip        = req.ip || req.socket.remoteAddress;

  const ts = Date.now();

  // device_id from the same Redis device:{ip} mapping heartbeat maintains —
  // browser_history is keyed the same way dns_logs already is, so a
  // student's history and DNS history can be correlated by device.
  let deviceId = null;
  try {
    const cached = await redis.get(`device:${ip}`);
    if (cached) deviceId = JSON.parse(cached).deviceId || null;
  } catch { /* not fatal — history just won't have a device_id for this row */ }

  // Tags this row with the active lesson session (if any) so a teacher can
  // later scope a student's history to just this lesson — same join
  // policyResolver.js's resolvePolicy() uses to decide lesson mode.
  const lessonSessionId = await getActiveLessonSessionId(studentId).catch(() => null);

  let action = null, block_reason = null, hostname = null, stillBlocked = true;
  if (is_direct_ip) {
    action       = blocked ? 'blocked' : 'allowed';
    block_reason = blocked ? 'direct_ip' : null;
  } else if (blocked === true && event === 'navigation') {
    action       = 'blocked';
    block_reason = BLOCK_PAGE_REASONS[chromeReason];
    if (!block_reason) {
      // Nothing blocks it any more: Chrome goes by an answer it remembered.
      const why = await passiveMode.whyChromeBlocked(studentId, url, ip).catch(() => 'policy');
      stillBlocked = !!why;
      block_reason = why || 'policy';
    }
  } else if (event === 'navigation') {
    // For an actual navigation (not a tab-closed report), look up the most
    // recent matching dns_logs row so both the teacher's live view AND the
    // persisted browser_history row can show WHY a domain was blocked,
    // without a separate polling endpoint — the DNS engine already decided
    // allow/block before the browser ever got here.
    try {
      hostname = new URL(url).hostname;
      const { rows } = await query(
        `SELECT action, block_reason FROM dns_logs
         WHERE user_id = $1 AND domain = $2
         ORDER BY queried_at DESC LIMIT 1`,
        [studentId, hostname]
      );
      if (rows[0]) { action = rows[0].action; block_reason = rows[0].block_reason; }
    } catch { /* malformed URL — skip the lookup, not fatal */ }
  }

  // Proactive ("risky_category") screenshot trigger — catches content that
  // the in-page text keyword scanner wouldn't (image-only pages, slurs
  // rendered as images, anything on a domain we've never categorized yet).
  // Only makes sense for a page that actually loaded — a blocked navigation
  // never rendered anything worth screenshotting, and dns_logs already has
  // that evidence. Same exact URL re-fired within 15 min is suppressed
  // (tab refocus, reload); a *different* URL always gets evaluated fresh,
  // even on the same domain, even seconds later.
  let requestScreenshot = false;
  let riskCategory = null;
  let site = {};
  if (event === 'navigation' && !is_direct_ip && action !== 'blocked' && hostname) {
    try {
      const category = await getCategoryForDomain(hostname);
      // Chrome asked before the page opened (may-open), unless the server
      // couldn't be reached then or the extension is an older one.
      const may = await passiveMode.mayOpen(studentId, url, ip);
      site = may.blocked ? { block: { host: hostname, byTeacher: may.byTeacher } } : await siteReview.onVisit({ studentId, hostname, category, ip });
      // The site check decides which unknown sites need a picture. Without it,
      // every one gets one.
      if (category ? HIGH_RISK_CATEGORIES.has(category) && !site.block : site.off) {
        const { rows: recent } = await query(
          `SELECT 1 FROM screenshots WHERE student_id = $1 AND url = $2
           AND created_at > NOW() - INTERVAL '${PROACTIVE_SAME_URL_THROTTLE_MS / 1000} seconds' LIMIT 1`,
          [studentId, url.substring(0, 2000)]
        );
        if (!recent[0]) {
          requestScreenshot = true;
          riskCategory = category || 'uncategorized';
        }
      }
    } catch { /* category lookup is best-effort — never block the tab-event on it */ }
  }

  // Passive mode: this page opened, but would ClassGuard have blocked it?
  const would = event === 'navigation' && !is_direct_ip && blocked !== true && await isOn(studentId)
    ? await passiveMode.checkVisit(studentId, url, ip).catch(() => null) : null;

  // Write to Redis stream — drained to browser_history by
  // scheduler.js's drainTabEvents() every 5s. MAXLEN is just a safety cap in
  // case the drain falls behind/is down; normal operation never gets close.
  await redis.xadd(
    'classguard:tab-events',
    'MAXLEN', '~', 50000,
    '*',
    'student_id',        studentId,
    'device_id',         deviceId || '',
    'lesson_session_id', lessonSessionId || '',
    'url',               url.substring(0, 1000),
    'title',             title.substring(0, 200),
    'event',             event,
    'action',            action || '',
    'block_reason',      block_reason || '',
    'is_direct_ip',      is_direct_ip ? '1' : '0',
    'ts',                ts.toString(),
    'would_block',       would?.reason || '',
    'would_scope',       would?.scope || '',
    'would_policies',    would?.policies.join(',') || ''
  ).catch(() => {});

  // Emit to teacher dashboards via the Socket.io bridge
  events.emit('student:activity', {
    studentId,
    url:   url.substring(0, 1000),
    title: title.substring(0, 200),
    event,
    action,
    block_reason,
    is_direct_ip,
    ts,
  });

  // inActiveLesson piggybacks on lessonSessionId, already computed above for
  // the Redis stream tag — lets the extension know whether to show the
  // Raise Hand button without a separate polling endpoint, since tab-event
  // already fires on every navigation.
  res.json({ ok: true, requestScreenshot, riskCategory, inActiveLesson: !!lessonSessionId,
    stillBlocked, blockSite: site.block, checkSite: site.check, screenshotSite: site.screenshot });
});

// ---------------------------------------------------------------------------
// POST /api/v1/extension/may-open
// Asked as a page starts to open, for what the student's downloaded rules can't
// hold: the blocklists and categories. Nothing is recorded here.
// Body: { url }   Reply: { blocked, byTeacher?, seconds }
// ---------------------------------------------------------------------------
router.post('/may-open', authenticate, async (req, res) => {
  const { url } = req.body;
  if (typeof url !== 'string' || !/^https?:\/\//.test(url) || !URL.canParse(url)) return res.status(400).json({ error: 'url required' });
  if (req.user.role !== 'student') return res.json(await staffFilter.mayOpen(req.user.userId, url.slice(0, 2000), req.ip));
  res.json(await passiveMode.mayOpen(req.user.userId, url.slice(0, 2000), req.ip));
});

// ---------------------------------------------------------------------------
// The staff filter (services/staffFilter.js).
// POST /api/v1/extension/staff-blocked   the block page was shown. Only counted, per day.
//   Body: { url }   Reply: { stillBlocked }
// POST /api/v1/extension/staff-request   asks for a blocked site
//   Body: { domain, reason }
// ---------------------------------------------------------------------------
const staffPosts = new Allowance({ burst: 60, perSecond: 0.2 });
const ofStaff = (req, res, next) => {
  if (req.user.role === 'student') return res.status(403).json({ error: 'Only for staff' });
  if (!staffPosts.take(req.user.userId)) return res.status(429).json({ error: 'That was a lot at once. Wait a few minutes, then try again.' });
  next();
};
router.post('/staff-blocked', authenticate, ofStaff, async (req, res) => {
  const { url } = req.body;
  if (typeof url !== 'string' || !/^https?:\/\//.test(url) || !URL.canParse(url)) return res.status(400).json({ error: 'url required' });
  res.json(await staffFilter.countBlock(req.user.userId, url.slice(0, 2000), req.ip));
});
router.post('/staff-request', authenticate, ofStaff, async (req, res) => {
  try {
    res.status(201).json(await staffFilter.ask(req.user.userId, { ...req.body, ip: req.ip }));
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// POST /api/v1/extension/attempt
// Sent as a page starts to load while passive mode is on. Another
// filter may stop the page, and then tab-event never hears of it. Only counted,
// without the student, when ClassGuard would have blocked it.
// Body: { url }
// ---------------------------------------------------------------------------
router.post('/attempt', authenticate, async (req, res) => {
  const { url } = req.body;
  if (typeof url !== 'string') return res.status(400).json({ error: 'url required' });
  if (req.user.role !== 'student' || !(await isOn(req.user.userId))) return res.json({ ok: true });
  const would = await passiveMode.checkVisit(req.user.userId, url.slice(0, 2000), req.ip);
  if (would) {
    await redis.xadd('classguard:tab-events', 'MAXLEN', '~', 50000, '*',
      'event', 'attempt', 'url', new URL(url.slice(0, 2000)).origin, 'ts', Date.now().toString(),
      'would_block', would.reason, 'would_scope', would.scope, 'would_policies', would.policies.join(','));
  }
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// POST /api/v1/extension/site-check
// What the extension found on a page of a site nobody has categorized, after
// tab-event asked for it (checkSite). The page's text stays on the device: this
// only gets which listed words matched, the title and the linked hosts.
// Body: { id, page: { title, head, body, rating, password, links } }
// ---------------------------------------------------------------------------
router.post('/site-check', authenticate, async (req, res) => {
  try {
    res.json(await siteReview.checkSite({ studentId: req.user.userId, id: req.body.id, page: req.body.page || {}, ip: req.ip }));
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// POST /api/v1/extension/image-hit
// The extension blurred pictures that look like pornography. Puts the site on
// the Site Review page. The picture itself is never sent.
// Body: { url, images, score }   score: 0 to 1, the strongest match
// ---------------------------------------------------------------------------
router.post('/image-hit', authenticate, async (req, res) => {
  if (req.user.role !== 'student') return res.json({ recorded: false });
  try {
    res.json(await siteReview.recordImageHit({ ...req.body, studentId: req.user.userId, ip: req.ip }));
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// POST /api/v1/extension/raise-hand
// Student signals for help/attention during an active lesson. Ephemeral —
// no persistence, same as ClassPulse's own classpulse:help_request — this
// is a live nudge to the teacher's dashboard, not an accountability record.
// No-ops (still 200) if the student isn't actually in an active lesson right
// now, so a stale client can't spam a request that goes nowhere.
// ---------------------------------------------------------------------------
const hands = new Allowance({ burst: 5, perSecond: 0.1 });
router.post('/raise-hand', authenticate, async (req, res) => {
  const studentId = req.user.userId;
  if (!hands.take(studentId)) return res.json({ ok: true }); // the teacher already knows
  const lessonSessionId = await getActiveLessonSessionId(studentId).catch(() => null);
  if (lessonSessionId) {
    const ts = Date.now();
    await liveClass.raiseHand(studentId, ts).catch(() => {});
    events.emit('student:raise_hand', { studentId, ts });
  }
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// POST /api/v1/extension/internal/tab-events/bulk
// Internal-secret only. A standby node forwards browser-history events here
// when its own Postgres is a read-only streaming replica — see
// services/scheduler.js's insertOrForwardBrowserHistory. Same role as
// routes/dns.js's /internal/dns-logs/bulk for dns_logs.
// ---------------------------------------------------------------------------
router.post('/internal/tab-events/bulk', authenticate, requireSuperadmin, async (req, res) => {
  const { records } = req.body;
  if (!Array.isArray(records) || records.length === 0) {
    return res.status(400).json({ error: 'records (non-empty array) is required' });
  }
  try {
    const { insertBrowserHistoryBatch } = require('../services/scheduler');
    await insertBrowserHistoryBatch(records);
    res.json({ inserted: records.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// GET /api/v1/extension/browser-history
// Persisted tab-navigation history (browser_history, drained from the same
// Redis stream that powers the live teacher view). Mirrors routes/dns.js's
// GET /dns/logs filtering/pagination/teacher-scoping shape.
//
// Query params: student_id, url (substring match), action, is_direct_ip, from, to, page, limit
// ---------------------------------------------------------------------------
router.get('/browser-history', authenticate, requirePermission('browser_history.view', 'class_activity.view', { places: true }), async (req, res) => {
  const {
    student_id, url, action, is_direct_ip, lesson_session_id,
    from, to,
    page = 1, limit = 50,
  } = req.query;

  const PAGE_LIMIT = Math.min(parseInt(limit, 10) || 50, 500);
  const OFFSET     = (Math.max(parseInt(page, 10) || 1, 1) - 1) * PAGE_LIMIT;

  const conditions = [];
  const values     = [];

  const fromTs = from ? new Date(from) : new Date(Date.now() - 86400_000);
  const toTs   = to   ? new Date(to)   : new Date();

  conditions.push(`visited_at >= $${values.length + 1}`); values.push(fromTs);
  conditions.push(`visited_at <= $${values.length + 1}`); values.push(toTs);
  conditions.push('closed IS NOT TRUE'); // closing a page isn't another visit

  if (student_id) {
    conditions.push(`user_id = $${values.length + 1}`);
    values.push(student_id);
  }
  if (url) {
    conditions.push(`url ILIKE $${values.length + 1}`);
    values.push(`%${url}%`);
  }
  if (action && ['allowed', 'blocked'].includes(action)) {
    conditions.push(`action = $${values.length + 1}`);
    values.push(action);
  }
  if (is_direct_ip === 'true') {
    conditions.push(`is_direct_ip = true`);
  }
  if (lesson_session_id) {
    conditions.push(`lesson_session_id = $${values.length + 1}`);
    values.push(lesson_session_id);
  }

  // Teachers can only see their own students — same scoping as dns.js's /logs
  if (!can(req.user, 'browser_history.view')) {
    const covered = places.personIn(places.limitsOf(req.user, 'browser_history.view'), 'bh.user_id', values);
    conditions.push(`(${covered} OR user_id IN (
      SELECT cm.student_id FROM class_members cm
      JOIN classes c ON c.id = cm.class_id
      WHERE c.id IN (SELECT class_id FROM class_staff WHERE user_id = $${values.length + 1})
    ))`);
    values.push(req.user.userId);
  }

  const where = `WHERE ${conditions.join(' AND ')}`;

  const [{ rows: history }, { rows: countRow }] = await Promise.all([
    query(
      `SELECT bh.*, u.full_name AS student_name, u.email AS student_email
       FROM browser_history bh
       LEFT JOIN users u ON u.id = bh.user_id
       ${where}
       ORDER BY bh.visited_at DESC
       LIMIT ${PAGE_LIMIT} OFFSET ${OFFSET}`,
      values
    ),
    query(`SELECT COUNT(*) AS total FROM browser_history bh ${where}`, values),
  ]);

  res.json({
    total:   parseInt(countRow[0].total, 10),
    page:    parseInt(page, 10),
    limit:   PAGE_LIMIT,
    results: history,
  });
});

// ---------------------------------------------------------------------------
// GET /api/v1/extension/policy
// Returns the student's effective policy (same as /users/me/effective-policy
// but also accepted by the extension without a double-auth round-trip).
// ---------------------------------------------------------------------------
router.get('/policy', authenticate, async (req, res) => {
  res.json(await forChrome(await resolvePolicy(req.user.userId, await locationOf(req.ip)), req.user.userId));
});

// ---------------------------------------------------------------------------
// GET /api/v1/extension/managed-config
// Returns the public server config that the extension needs.
// This is unauthenticated so unregistered devices can bootstrap.
// ---------------------------------------------------------------------------
router.get('/managed-config', (req, res) => {
  res.json({
    serverUrl:      config.appUrl || process.env.APP_URL || '',
    version:        config.version,
  });
});

// ---------------------------------------------------------------------------
// GET /api/v1/extension/build-config
// Internal-only (x-internal-secret) — polled by the extension-builder's
// watch loop so the Chrome extension's OAuth client ID and public URL come
// from Settings > Integrations > Chrome Extension (stored in Postgres,
// already replicated across HA nodes) instead of per-node .env editing.
//
// publicUrl resolution order: explicit override -> the live TLS domain (the
// one actually serving HTTPS, since chrome.identity/CRX downloads require it)
// -> APP_URL as a last-resort dev fallback.
// ---------------------------------------------------------------------------
// The file that tells Chrome a Mac or a PC is the school's, for staff policies.
// system: 'mac' or 'windows'.
router.get('/school-computer/:system', authenticate, requirePermission('integrations.view'), async (req, res) => {
  try {
    const { name, type, content } = await staffFilter.mark(req.params.system);
    res.attachment(name).type(type).send(content);
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
});

router.get('/build-config', authenticate, requirePermission('integrations.view'), async (req, res) => {
  const { rows: [client] } = await query("SELECT value FROM settings WHERE key = 'extension_oauth_client_id'");
  const { url, source: urlSource } = await publicUrl();

  res.json({
    googleClientId: client?.value || '',
    refusedClient: JSON.parse(await redis.get('extension:refused-client').catch(() => null) || 'null'),
    publicUrl: url,
    urlSource,
    // Known before the first build, which needs the client ID that Google only
    // gives out for an extension ID.
    extensionId: extensionKey.publicId(),
  });
});

// ---------------------------------------------------------------------------
// GET /api/v1/extension/keywords
// Returns the active keyword list for in-extension content scanning.
// Returned as a compact array — extension does local matching, never sends text.
// ---------------------------------------------------------------------------
router.get('/keywords', authenticate, ofStudents([]), async (req, res) => {
  const { rows } = await query(
    `SELECT keyword, category FROM content_keywords WHERE is_active = true ORDER BY keyword`
  );
  res.json(rows);
});

// ---------------------------------------------------------------------------
// Keyword management (admin) — the seed list only ever covered 4 adult-content
// terms; this is the one place admins can actually grow it (no way to do so
// before this existed except hand-editing SQL). Deliberately admin-only and
// separate from the per-policy domain/URL rule editor — these are in-page
// TEXT matches, not domain rules.
// ---------------------------------------------------------------------------
router.get('/keywords/manage', authenticate, requirePermission('safety_alerts'), async (req, res) => {
  const { rows } = await query(
    `SELECT k.id, k.keyword, k.category, k.is_active, k.created_at, u.full_name AS added_by_name
     FROM content_keywords k LEFT JOIN users u ON u.id = k.added_by
     ORDER BY k.category, k.keyword`
  );
  res.json(rows);
});

router.post('/keywords', authenticate, requirePermission('safety_alerts'), async (req, res) => {
  const { keyword, category = 'profanity' } = req.body;
  if (!keyword?.trim()) return res.status(400).json({ error: 'keyword required' });

  const { rows } = await query(
    `INSERT INTO content_keywords (keyword, category, added_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (keyword) DO UPDATE SET category = EXCLUDED.category, is_active = true
     RETURNING id, keyword, category, is_active`,
    [keyword.trim().toLowerCase(), category, req.user.userId]
  );
  res.json(rows[0]);
});

router.patch('/keywords/:id', authenticate, requirePermission('safety_alerts'), async (req, res) => {
  const { is_active, category } = req.body;
  const sets = [], params = [];
  if (is_active !== undefined) { sets.push(`is_active = $${params.length+1}`); params.push(is_active); }
  if (category !== undefined)  { sets.push(`category = $${params.length+1}`);  params.push(category); }
  if (!sets.length) return res.status(400).json({ error: 'nothing to update' });

  params.push(req.params.id);
  const { rows } = await query(
    `UPDATE content_keywords SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING id`,
    params
  );
  if (!rows.length) return res.status(404).json({ error: 'not found' });
  res.json({ ok: true });
});

router.delete('/keywords/:id', authenticate, requirePermission('safety_alerts'), async (req, res) => {
  await query(`DELETE FROM content_keywords WHERE id = $1`, [req.params.id]);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// POST /api/v1/extension/screenshot
// Receives a screenshot (PNG data URL) from the extension.
// Body: { data_url, url, title, trigger, trigger_detail, site_review?, alert_id? }
// data_url may be null for a flagged page that Chrome couldn't take a picture of.
// alert_id adds the picture to an alert from POST /concern.
// site_review is the host, when the picture is for the Site Review page.
// ---------------------------------------------------------------------------
// About what a page with flagged words on every visit causes in a busy hour.
const pictures = new Allowance({ burst: 40, perSecond: 0.05 });

router.post('/screenshot', authenticate, ofStudents({ ok: true, id: null, kept: false }), async (req, res) => {
  const { data_url, url, title, trigger = 'manual', trigger_detail, site_review, alert_id } = req.body;
  const noPicture = data_url === null && !site_review && !alert_id && ['content_violation', 'risky_category'].includes(trigger);

  if (typeof url !== 'string' || !url || (!noPicture && (typeof data_url !== 'string' || !data_url))) return res.status(400).json({ error: 'data_url and url required' });
  if (trigger === 'concern' && !alert_id) return res.status(400).json({ error: 'alert_id required' });

  // With the newer checks on, words on a page are only kept as background.
  if (trigger === 'content_violation' && /\(self_harm\)\s*$/.test(trigger_detail || '') && await concerns.appliesTo(req.user)) {
    const text = String(trigger_detail).match(/^keyword:(.+) \(self_harm\)\s*$/)?.[1];
    await concerns.record(req.user.userId, { source: 'page', text, url, title });
    return res.json({ ok: true, id: null, kept: false });
  }

  // Strip the data URL header and decode
  const matches = noPicture ? null : data_url.match(/^data:image\/(png|jpeg|webp);base64,(.+)$/);
  if (!matches && !noPicture) return res.status(400).json({ error: 'invalid data_url format' });

  const ext    = matches?.[1];
  const buffer = matches ? Buffer.from(matches[2], 'base64') : null;

  // The start of a PNG, JPEG or WebP file, so that nothing else ends up on the disk.
  if (buffer && !/^(89504e47|ffd8ff|52494646)/.test(buffer.toString('hex', 0, 4))) return res.status(400).json({ error: 'not a picture' });

  const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024; // 10 MB
  if (buffer?.length > MAX_SCREENSHOT_BYTES) {
    return res.status(400).json({ error: 'Screenshot too large (max 10 MB)' });
  }

  // Store in YYYY/MM/DD subdirectory
  const now     = new Date();
  const dateDir = path.join(SCREENSHOT_DIR,
    now.getFullYear().toString(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0')
  );
  const filename  = `${Date.now()}-${req.user.userId.slice(0, 8)}-${crypto.randomBytes(3).toString('hex')}.${ext}`;
  const filePath  = path.join(dateDir, filename);
  let   relPath   = buffer ? path.relative(SCREENSHOT_DIR, filePath) : null;
  const write = async () => {
    await fs.promises.mkdir(dateDir, { recursive: true });
    await fs.promises.writeFile(filePath, buffer);
  };

  // The picture for something the student typed. Goes only to their own alert, once.
  if (alert_id) {
    const { rows: [waiting] } = await query(
      `SELECT id FROM screenshots WHERE id::text = $1 AND student_id = $2 AND trigger = 'concern' AND file_path IS NULL
         AND COALESCE(last_repeat_at, created_at) > NOW() - INTERVAL '10 minutes'`, [String(alert_id), req.user.userId]);
    if (!waiting || !await roomOnDisk(req.user.userId, buffer.length).catch(() => true)) return res.json({ ok: true, id: null, kept: false });
    await write();
    await query('UPDATE screenshots SET file_path = $2, file_size = $3 WHERE id = $1', [waiting.id, relPath, buffer.length]);
    return res.json({ ok: true, id: waiting.id });
  }

  // Rule-based risk score — works with zero AI configured. content_violation's
  // category is embedded in trigger_detail as "keyword:foo (category)";
  // risky_category passes the bare category string directly. Both triggers
  // only ever fire on a page that actually rendered, so action is 'allowed'.
  let riskScore = null, riskCategory = null;
  if (trigger === 'content_violation' || trigger === 'risky_category') {
    riskCategory = trigger === 'risky_category'
      ? trigger_detail
      : trigger_detail?.match(/\(([a-z_]+)\)\s*$/i)?.[1] || null;
    ({ score: riskScore } = await computeRiskScore({
      studentId: req.user.userId, category: riskCategory, action: 'allowed',
    }));
    // Only suspected so far. It waits in Site Review instead of paging staff.
    if (site_review) riskScore = Math.min(riskScore, 84);
  }

  // An urgent alert always gets through. The same again soon after is counted on
  // that alert. Anything else has to fit in what one student can send.
  // If staff already dealt with that one, this is a new alert.
  const urgent = riskScore >= 85;
  let subject = riskCategory;
  let alert = urgent && await firstAlert(req.user.userId, subject);
  if (urgent && !alert) {
    const { rows: [last] } = await query(
      `SELECT id, status FROM screenshots
       WHERE student_id = $1 AND risk_category IS NOT DISTINCT FROM $2 AND alerted_at IS NOT NULL
       ORDER BY created_at DESC LIMIT 1`, [req.user.userId, riskCategory]);
    if (['resolved', 'dismissed'].includes(last?.status)) {
      subject = `${riskCategory}:${last.id}`;
      alert = await firstAlert(req.user.userId, subject);
    } else if (last) {
      await query('UPDATE screenshots SET repeats = repeats + 1, last_repeat_at = NOW() WHERE id = $1', [last.id]);
    }
  }
  // Without a picture, a page that is only unknown says nothing.
  if (!alert && noPicture && trigger === 'risky_category') return res.json({ ok: true, id: null, kept: false });
  if (!alert) {
    const fits = pictures.take(req.user.userId) && await roomOnDisk(req.user.userId, buffer?.length || 0).catch(() => true);
    if (!fits) return res.json({ ok: true, id: null, kept: false });
  }

  // A full disk must not cost an alert.
  if (buffer) {
    await write().catch((err) => {
      if (!alert) throw err;
      console.error('[screenshot] alert kept without its picture:', err.message);
      relPath = null;
    });
  }
  const { rows } = await query(
    `INSERT INTO screenshots
       (student_id, url, page_title, trigger, trigger_detail, file_path, file_size, risk_score, risk_category, alerted_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, CASE WHEN $10 THEN NOW() END) RETURNING id, created_at`,
    [req.user.userId, url.substring(0, 2000), title?.substring(0, 500) || null,
     trigger, trigger_detail || null, relPath, relPath ? buffer.length : null, riskScore, riskCategory, alert]
  ).catch(async (err) => {
    // So that the next try alerts.
    if (alert) await forgetAlert(req.user.userId, subject);
    throw err;
  });

  const screenshot = rows[0];
  if (alert) await alertHistory.note(screenshot.id, 'matched', { level: 'urgent', rule: trigger_detail || null, source: 'Words on a page', host: concerns.hostOf(url) });
  if (site_review) {
    await siteReview.attachScreenshot({ host: site_review, url, screenshotId: screenshot.id })
      .catch(err => console.error('[site-review/screenshot]', err.message));
  }

  if (alert) {
    query(`SELECT full_name, email FROM users WHERE id = $1`, [req.user.userId]).then(({ rows: u }) => {
      const studentName = u[0]?.full_name || 'Unknown student';
      const studentEmail = u[0]?.email || '';
      sendSafetyAlert({
        studentId: req.user.userId, studentName, category: riskCategory, riskScore, url, screenshotId: screenshot.id,
      }).catch(err => console.error('[safety-alert/email]', err.message));
      zammad.createTicketForEvent('safety_alert', {
        title: `Safety Alert — ${riskCategory} (Score: ${riskScore}) — ${studentName}`,
        body:  `A student safety alert was triggered in ClassHawk.\n\nStudent: ${studentName}\nCategory: ${riskCategory}\nRisk Score: ${riskScore}\nURL: ${url}\nScreenshot ID: ${screenshot.id}`,
        customerEmail: studentEmail,
      }).catch(err => console.error('[zammad/safety-alert]', err.message));
    }).catch(() => {});
    events.emit('safety:urgent_alert', {
      screenshotId: screenshot.id, studentId: req.user.userId, category: riskCategory, riskScore, url,
      created_at: screenshot.created_at,
    });
  }

  // Emit to teacher dashboards
  events.emit('student:screenshot', {
    studentId:    req.user.userId,
    screenshotId: screenshot.id,
    url,
    trigger,
    trigger_detail,
    created_at: screenshot.created_at,
  });

  // Kick off async AI analysis for violation triggers
  if (relPath && (trigger === 'content_violation' || trigger === 'policy_block')) {
    analyseScreenshot(screenshot.id, filePath, buffer).catch(() => {});
  }

  res.json({ ok: true, id: screenshot.id });
});

// Fire-and-forget AI vision analysis
async function analyseScreenshot(screenshotId, filePath, buffer) {
  const { rows: cfg } = await pool.query(
    `SELECT key, value FROM settings WHERE key IN ('ai_provider','ai_api_key','ai_model')`
  );
  const settings = Object.fromEntries(cfg.map(r => [r.key, r.value]));
  if (!settings.ai_provider || settings.ai_provider === 'none') return;

  try {
    let result = null;

    if (settings.ai_provider === 'claude') {
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      const client = new Anthropic({ apiKey: settings.ai_api_key });
      const response = await client.messages.create({
        model: settings.ai_model || 'claude-haiku-4-5-20251001',
        max_tokens: 256,
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: buffer.toString('base64') } },
            { type: 'text', text: 'Analyze this school browser screenshot for inappropriate content. Respond with JSON only: {"flagged": bool, "category": "adult|violence|self_harm|profanity|other|safe", "confidence": 0.0-1.0, "reasoning": "one sentence"}' },
          ],
        }],
      });
      result = JSON.parse(response.content[0].text.match(/\{[\s\S]*\}/)?.[0] || '{}');
    } else if (settings.ai_provider === 'openai') {
      const axios = require('axios');
      const r = await axios.post(
        `${settings.ai_base_url || 'https://api.openai.com'}/v1/chat/completions`,
        {
          model: settings.ai_model || 'gpt-4o-mini',
          messages: [{
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: `data:image/png;base64,${buffer.toString('base64')}` } },
              { type: 'text', text: 'Is this school browser screenshot inappropriate? JSON only: {"flagged": bool, "category": "adult|violence|self_harm|profanity|other|safe", "confidence": 0.0-1.0, "reasoning": "one sentence"}' },
            ],
          }],
          max_tokens: 256,
        },
        { headers: { Authorization: `Bearer ${settings.ai_api_key}` } }
      );
      result = JSON.parse(r.data.choices[0].message.content.match(/\{[\s\S]*\}/)?.[0] || '{}');
    }

    if (result && typeof result.flagged === 'boolean') {
      await pool.query(
        `UPDATE screenshots SET ai_flagged = $1, ai_category = $2, ai_confidence = $3, ai_reasoning = $4
         WHERE id = $5`,
        [result.flagged, result.category, result.confidence, result.reasoning, screenshotId]
      );
    }
  } catch (err) {
    console.error('[screenshot/ai]', err.message);
  }
}

// One student's screenshots: with the permission, in the places it is limited to,
// or for a student of their own. Without class_screens that last one never
// applies, since the action has to match.
async function mayReview(req, permission, studentId) {
  if (await places.reaches(req.user, studentId, permission)) return true;
  return can(req.user, `class_screens.${permission.split('.')[1]}`) && teacherOwnsStudent(req.user.userId, studentId);
}

// An alert about what a student typed isn't for every teacher who has them in class.
const mayHandle = (req, permission, shot) => (shot.trigger === 'concern'
  ? places.reaches(req.user, shot.student_id, permission) : mayReview(req, permission, shot.student_id));

// ---------------------------------------------------------------------------
// GET /api/v1/extension/screenshots  — admin/teacher list
// ---------------------------------------------------------------------------
router.get('/screenshots', authenticate, requirePermission('screenshots.view', 'class_screens.view', { places: true }), async (req, res) => {
  const { id, student_id, class_id, from, trigger, flagged, status, limit = 50, offset = 0 } = req.query;

  // A teacher could previously browse ANY student's screenshots, not just
  // their own roster — the old role check only looked at role, never
  // ownership. Admins/superadmins are intentionally not roster-limited
  // (that's the point of the Live View feature too), but a teacher is.
  if (!can(req.user, 'screenshots.view')) {
    if (student_id) {
      if (!(await mayReview(req, 'screenshots.view', student_id))) {
        return res.status(403).json({ error: 'This student is not on one of your rosters' });
      }
    } else {
      // No student_id filter: restrict the whole list to the teacher's roster
      // rather than letting it return every student in the district.
    }
  }

  const conditions = [];
  const params     = [];

  if (id) { conditions.push(`s.id::text = $${params.length+1}`); params.push(String(id)); }
  if (student_id) { conditions.push(`s.student_id = $${params.length+1}`); params.push(student_id); }
  if (class_id)   { conditions.push(`s.student_id IN (SELECT student_id FROM class_members WHERE class_id::text = $${params.length+1})`); params.push(String(class_id)); }
  if (from && !Number.isNaN(Date.parse(from))) { conditions.push(`s.created_at >= $${params.length+1}`); params.push(new Date(from)); }
  if (trigger)    { conditions.push(`s.trigger = $${params.length+1}`);    params.push(trigger); }
  if (flagged !== undefined) {
    conditions.push(`s.ai_flagged = $${params.length+1}`);
    params.push(flagged === 'true');
  }
  if (status) { conditions.push(`s.status = $${params.length+1}`); params.push(status); }
  if (!can(req.user, 'screenshots.view') && !student_id) {
    const covered = places.personIn(places.limitsOf(req.user, 'screenshots.view'), 's.student_id', params);
    conditions.push(`(${covered} OR s.student_id IN (
      SELECT cm.student_id FROM class_members cm
      JOIN classes c ON c.id = cm.class_id
      WHERE c.id IN (SELECT class_id FROM class_staff WHERE user_id = $${params.length+1})
    ))`);
    params.push(req.user.userId);
  }

  // What a student typed is for the people who handle safety alerts, not for
  // every teacher who has them in class.
  if (!can(req.user, 'screenshots.view')) {
    conditions.push(`(s.trigger <> 'concern' OR ${places.personIn(places.limitsOf(req.user, 'screenshots.view'), 's.student_id', params)})`);
  }
  // Background only on request.
  if (!status && !id) conditions.push(`s.status <> 'background'`);

  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  const { rows } = await pool.query(
    `SELECT s.*, u.full_name AS student_name, u.email AS student_email,
            a.full_name AS assignee_name
     FROM screenshots s
     JOIN users u ON u.id = s.student_id
     LEFT JOIN users a ON a.id = s.assigned_to
     ${where}
     ORDER BY (s.status = 'new') DESC, s.risk_score DESC NULLS LAST, s.created_at DESC
     LIMIT $${params.length+1} OFFSET $${params.length+2}`,
    [...params, limit, offset]
  );

  // Logged only for the targeted "this one student's screenshots" case —
  // an unfiltered roster browse isn't the single-student-stalking risk
  // this audit trail exists for, and doesn't map cleanly onto a schema
  // that requires exactly one student per row.
  if (student_id) {
    logDeviceView({
      viewerId: req.user.userId, studentId: student_id, action: 'screenshot_list_viewed',
      detail: { count: rows.length, trigger: trigger || null },
    }).catch(err => console.error('[device-view-audit] log failed:', err.message));
  }

  res.json(rows.map(({ file_path, ...s }) => ({ ...s, has_picture: !!file_path })));
});

// ---------------------------------------------------------------------------
// GET /api/v1/extension/screenshots/:id/matches — what the student typed or
// searched for. Only here, and each reading is recorded.
// ---------------------------------------------------------------------------
router.get('/screenshots/:id/matches', authenticate, requirePermission('screenshots.view', { places: true }), async (req, res) => {
  const { rows: [alert] } = await query('SELECT id, student_id, created_at FROM screenshots WHERE id::text = $1', [req.params.id]);
  if (!alert) return res.status(404).json({ error: 'not found' });
  if (!(await places.reaches(req.user, alert.student_id, 'screenshots.view'))) return res.status(403).json({ error: 'This student is not in your schools' });
  const matches = await concerns.matchesOf(alert);
  await logDeviceView({ viewerId: req.user.userId, studentId: alert.student_id, action: 'concern_viewed', detail: { alert_id: alert.id } });
  await alertHistory.opened(alert.id, req.user.userId);
  res.json({ matches });
});

// GET /api/v1/extension/screenshots/:id/history — what happened with an alert
router.get('/screenshots/:id/history', authenticate, requirePermission('screenshots.view', 'class_screens.view', { places: true }), async (req, res) => {
  const { rows: [alert] } = await query('SELECT id, student_id, trigger FROM screenshots WHERE id::text = $1', [req.params.id]);
  if (!alert) return res.status(404).json({ error: 'not found' });
  if (!(await mayHandle(req, 'screenshots.view', alert))) return res.status(403).json({ error: 'This student is not on one of your rosters' });
  res.json({ history: await alertHistory.of(alert) });
});

// GET /api/v1/extension/urgent-waiting — urgent signs of self-harm nobody has
// started on, for the banner. Without names.
router.get('/urgent-waiting', authenticate, requirePermission('screenshots.view', { places: true }), async (req, res) => {
  const values = [];
  const covered = can(req.user, 'screenshots.view') ? 'true' : places.personIn(places.limitsOf(req.user, 'screenshots.view'), 's.student_id', values);
  const { rows } = await query(
    `SELECT s.id FROM screenshots s WHERE ${WAITING} AND alerted_at IS NOT NULL AND ${covered} ORDER BY alerted_at DESC LIMIT 100`, values);
  res.json({ ids: rows.map(r => r.id) });
});

// ---------------------------------------------------------------------------
// GET /api/v1/extension/screenshots/:id/image  — stream the PNG file
// ---------------------------------------------------------------------------
router.get('/screenshots/:id/image', authenticate, requirePermission('screenshots.view', 'class_screens.view', { places: true }), async (req, res) => {
  const { rows } = await pool.query('SELECT file_path, student_id, trigger, alerted_at FROM screenshots WHERE id = $1', [req.params.id]);
  if (!rows.length || !rows[0].file_path) return res.status(404).json({ error: 'not found' });

  if (!(await mayHandle(req, 'screenshots.view', rows[0]))) {
    return res.status(403).json({ error: 'This student is not on one of your rosters' });
  }

  const abs = path.join(SCREENSHOT_DIR, rows[0].file_path);
  if (!fs.existsSync(abs)) return res.status(404).json({ error: 'file not found' });

  logDeviceView({
    viewerId: req.user.userId, studentId: rows[0].student_id, action: 'screenshot_viewed',
    detail: { screenshot_id: req.params.id },
  }).catch(err => console.error('[device-view-audit] log failed:', err.message));

  if (rows[0].alerted_at) alertHistory.opened(req.params.id, req.user.userId).catch(err => console.error('[alert-history]', err.message));

  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  fs.createReadStream(abs).pipe(res);
});

// ---------------------------------------------------------------------------
// PATCH /api/v1/extension/screenshots/:id
// Ticket-style review workflow: assign a reviewer, move through
// new → in_review → resolved/dismissed, and leave a note on what was done
// about it (e.g. "spoke with student", "parent contacted").
// Body: { status?, assigned_to?, resolution_notes? } — all optional, only
// supplied fields are updated.
// ---------------------------------------------------------------------------
const SCREENSHOT_STATUSES = ['new', 'in_review', 'resolved', 'dismissed'];

router.patch('/screenshots/:id', authenticate, requirePermission('screenshots.edit', 'class_screens.edit', { places: true }), async (req, res) => {
  const { status, resolution_notes } = req.body;
  const assigned_to = req.body.assigned_to === 'self' ? req.user.userId : req.body.assigned_to;
  if (status && !SCREENSHOT_STATUSES.includes(status)) {
    return res.status(400).json({ error: `status must be one of ${SCREENSHOT_STATUSES.join(', ')}` });
  }

  const { rows: [shot] } = await pool.query('SELECT * FROM screenshots WHERE id::text = $1', [req.params.id]);
  if (!shot) return res.status(404).json({ error: 'not found' });
  if (!can(req.user, 'screenshots.edit')) {
    if (!(await mayHandle(req, 'screenshots.edit', shot))) {
      return res.status(403).json({ error: 'This student is not on one of your rosters' });
    }
  }

  const sets = [];
  const params = [];
  if (status !== undefined) {
    sets.push(`status = $${params.length + 1}`); params.push(status);
    if (status === 'resolved' || status === 'dismissed') {
      sets.push(`resolved_by = $${params.length + 1}`); params.push(req.user.userId);
      sets.push(`resolved_at = NOW()`);
    }
  }
  if (assigned_to !== undefined) { sets.push(`assigned_to = $${params.length + 1}`); params.push(assigned_to || null); }
  if (resolution_notes !== undefined) { sets.push(`resolution_notes = $${params.length + 1}`); params.push(resolution_notes); }

  if (!sets.length) return res.status(400).json({ error: 'nothing to update' });

  params.push(req.params.id);
  const { rows } = await pool.query(
    `UPDATE screenshots SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
    params
  );
  if (!rows.length) return res.status(404).json({ error: 'not found' });
  if (shot.alerted_at || shot.trigger === 'concern') {
    await alertHistory.changed(shot, rows[0], req.user.userId).catch(err => console.error('[alert-history]', err.message));
  }

  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// POST /api/v1/extension/request-screenshot
// Teacher requests a live screenshot from a student's device via Socket.io.
// Body: { student_id }
// ---------------------------------------------------------------------------
router.post('/request-screenshot', authenticate, requirePermission('screenshots.view', 'class_screens.view', { places: true }), async (req, res) => {
  const { student_id } = req.body;
  if (!student_id) return res.status(400).json({ error: 'student_id required' });

  if (!(await mayReview(req, 'screenshots.view', student_id))) {
    return res.status(403).json({ error: 'This student is not on one of your rosters' });
  }

  // Emit to the student's connected extension socket
  events.emit('teacher:screenshot_request', {
    studentId:   student_id,
    requestedBy: req.user.userId,
  });

  res.json({ ok: true, message: 'Screenshot request sent to device' });
});

// ---------------------------------------------------------------------------
// POST /api/v1/extension/liveview-frame
// One frame for the admin Live View feature (routes/liveView.js). Unlike
// POST /screenshot above, this is NEVER written to disk or the screenshots
// table — it's relayed straight through to whoever's currently watching
// (sockets/index.js's liveview:${studentId} room) and then discarded. A
// continuous stream of permanently-stored images from this would be a much
// bigger privacy footprint than the feature needs, and screenshots already
// have no retention/cleanup job (see migration 015's comment) — this
// deliberately doesn't add to that pile.
// Body: { data_url, url, title, size?, tabs? } — tabs (extension 0.0.22+)
// lists the student's open tabs so the viewer can see what else is open and
// close a specific one; older extensions simply omit it.
// ---------------------------------------------------------------------------
const MAX_LIVEVIEW_TABS = 100;

function sanitizeTabs(tabs) {
  if (!Array.isArray(tabs)) return null;
  return tabs.slice(0, MAX_LIVEVIEW_TABS)
    .filter(t => t && Number.isInteger(t.id))
    .map(t => ({
      id:       t.id,
      windowId: Number.isInteger(t.windowId) ? t.windowId : null,
      active:   t.active === true,
      title:    typeof t.title === 'string' ? t.title.slice(0, 300) : '',
      url:      typeof t.url === 'string' ? t.url.slice(0, 2000) : '',
    }));
}

router.post('/liveview-frame', authenticate, ofStudents({ ok: true }), async (req, res) => {
  const { data_url, url, title, size, tabs } = req.body;
  if (!data_url || !/^data:image\/(png|jpeg|webp);base64,/.test(data_url)) {
    return res.status(400).json({ error: 'invalid data_url format' });
  }

  events.emit('student:liveview_frame', {
    studentId: req.user.userId,
    dataUrl:   data_url,
    url:       url || null,
    title:     title || null,
    capturedAt: new Date().toISOString(),
    size:      size === 'thumb' ? 'thumb' : 'full',
    tabs:      sanitizeTabs(tabs),
  });

  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Remote device commands — lock/unlock screen, open/close tab. Same shape as
// request-screenshot above: authenticate, verify roster ownership, emit a
// teacher:* event for sockets/index.js to relay to the student's extension,
// log to teacher_actions for accountability.
// ---------------------------------------------------------------------------
// The class page says which class it is. Otherwise, one that this teacher has
// with this student.
async function classFor(req, student_id) {
  const { rows } = await query(
    `SELECT c.id FROM class_members cm JOIN classes c ON c.id = cm.class_id
     WHERE cm.student_id = $1 AND (c.id::text = $3 OR c.id IN (SELECT class_id FROM class_staff WHERE user_id = $2)) ORDER BY (c.id::text = $3) DESC NULLS LAST LIMIT 1`,
    [student_id, req.user.userId, typeof req.body.class_id === 'string' ? req.body.class_id : null]
  );
  return rows[0]?.id || null;
}

// Who did it, for the lock history.
const actor = (req) => ({ staffId: req.user.userId, adminId: req.user.impersonatedBy?.id });

async function logTeacherAction(req, student_id, action_type, detail = null) {
  // Best effort: the log shouldn't block the action.
  const classId = await classFor(req, student_id).catch(() => null);
  await query(
    `INSERT INTO teacher_actions (teacher_id, student_id, class_id, action_type, detail)
     VALUES ($1, $2, $3, $4, $5)`,
    [req.user.userId, student_id, classId, action_type, detail]
  ).catch(() => {});
}

// Body: { student_id } or { student_ids } for several at once, and message.
// In a group, accounts that are never locked are left out instead of refusing
// everyone. Also locks the whole Mac when the student's Mac has the ClassGuard
// app (services/macControl.js).
async function targets(req, res) {
  const { student_id, student_ids } = req.body;
  const group = student_ids !== undefined;
  const ids = group ? student_ids : [student_id];
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every(id => typeof id === 'string' && id)) {
    res.status(400).json({ error: 'student_id required' });
    return null;
  }
  if (!(await reachesStudents(req, ids))) {
    res.status(403).json({ error: 'This student is not on one of your rosters' });
    return null;
  }
  return { ids: [...new Set(ids)], group };
}

router.post('/lock-request', authenticate, requirePermission('class_control.edit'), async (req, res) => {
  const { message } = req.body;
  const target = await targets(req, res);
  if (!target) return;
  const lockedBy = await lockerName(req.user.userId);
  let locked = 0;
  for (const id of target.ids) {
    if (await includesNeverLocked([id])) {
      if (target.group) continue;
      return res.status(400).json({ error: NEVER_LOCKED_ERROR });
    }
    events.emit('teacher:lock_request', { studentId: id, message: message || null, lockedBy, classId: await classFor(req, id).catch(() => null), ...actor(req) });
    await logTeacherAction(req, id, 'lock', message || null);
    locked += 1;
  }
  res.json({ ok: true, students: locked });
});

// POST /api/v1/extension/override — a staff member typed their own override
// code on the lock screen in Chrome. Checked here, so that nothing about the
// codes is ever on a student's device. Body: { code, os }
const fiveWrongCodes = rateLimit({
  windowMs: 60_000, max: 5, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.user.userId,
  message: { error: 'Too many tries. Wait a minute, then try again.' },
});
router.post('/override', authenticate, (req, res, next) => {
  if (req.user.role === 'student' && typeof req.body.code === 'string' && req.body.code.length <= 40) return next();
  res.status(400).json({ error: 'A code is needed, typed on a student\'s device' });
}, fiveWrongCodes, async (req, res) => {
  if (await staffCodes.useInChrome(req.user.userId, req.body.code, req.body.os, req.ip)) return res.json({ ok: true });
  res.status(403).json({ error: 'That code doesn\'t work here.' });
});

router.post('/unlock-request', authenticate, requirePermission('class_control.edit'), async (req, res) => {
  const target = await targets(req, res);
  if (!target) return;
  for (const id of target.ids) {
    events.emit('teacher:unlock_request', { studentId: id, how: 'teacher', ...actor(req) });
    await logTeacherAction(req, id, 'unlock');
  }
  res.json({ ok: true, students: target.ids.length });
});

router.post('/open-tab-request', authenticate, requirePermission('class_control.edit'), async (req, res) => {
  const { url } = req.body;
  const target = await targets(req, res);
  if (!target) return;
  for (const id of target.ids) {
    events.emit('teacher:open_tab_request', { studentId: id, url: url || null });
    await logTeacherAction(req, id, 'open_tab', url || null);
  }
  res.json({ ok: true, students: target.ids.length });
});

// Body: { student_id, tab_id?, url? } — tab_id closes that specific tab (ids
// come from a Live View frame's tabs list); without it the active tab closes.
// url is only recorded in the action log.
router.post('/close-tab-request', authenticate, requirePermission('class_control.edit'), async (req, res) => {
  const { tab_id, url } = req.body;
  if (tab_id != null && !Number.isInteger(tab_id)) return res.status(400).json({ error: 'tab_id must be an integer' });
  const target = await targets(req, res);
  if (!target) return;
  for (const id of target.ids) {
    events.emit('teacher:close_tab_request', { studentId: id, tabId: target.group ? null : tab_id ?? null });
    await logTeacherAction(req, id, 'close_tab', typeof url === 'string' ? url.slice(0, 2000) : null);
  }
  res.json({ ok: true, students: target.ids.length });
});

module.exports = router;
