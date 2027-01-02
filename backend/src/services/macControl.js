// Locks, app blocks and live screens on students' Macs, and on Windows and Linux
// PCs with the ClassGuard app (services/pcApp.js). "Mac" means all of them here.
//
// Each Mac keeps one request open here (POST /mac-app/live). It is answered as
// soon as something changes for its student, or after WAIT_MS with no change,
// and the Mac asks again straight away. A Mac is always told everything that
// should be on right now, so a missed answer fixes itself with the next one.
const crypto = require('crypto');
const { query } = require('../db');
const events = require('../events');
const { assignedUser } = require('./macAppUse');
const { includesNeverLocked } = require('./neverLocked');
const { isOn } = require('./dryRun');
const lockHistory = require('./lockHistory');
const { idsFor, mainId } = require('./appFamilies');

const WAIT_MS       = 25_000;
const CONNECTED_MS  = 45_000;
const ASK_MS        = 30_000;
const APPS_KEPT_MS  = 60_000;
const NOTICE_MS     = 60_000;
const LOCK_MINUTES  = 120;
const MAX_APPS      = 200;
// SQL: names one lock. Locking the same student again makes a new one.
const LOCK_ID       = 'EXTRACT(EPOCH FROM locked_at)::text';

// Same lists as BlockList.swift and blocklist.go. Quitting these would break the
// device or a student's accessibility tools.
const PC_NEVER_BLOCK = [
  'classguard.exe', 'explorer.exe', 'dwm.exe', 'winlogon.exe', 'csrss.exe', 'lsass.exe', 'services.exe', 'svchost.exe',
  'smss.exe', 'wininit.exe', 'logonui.exe', 'sihost.exe', 'taskhostw.exe', 'fontdrvhost.exe', 'ctfmon.exe', 'conhost.exe',
  'shellexperiencehost.exe', 'startmenuexperiencehost.exe', 'searchhost.exe', 'textinputhost.exe', 'runtimebroker.exe',
  'applicationframehost.exe', 'lockapp.exe', 'systemsettings.exe', 'taskmgr.exe', 'userinit.exe', 'rdpclip.exe',
  'msedgewebview2.exe', 'narrator.exe', 'magnify.exe', 'osk.exe', 'tabtip.exe', 'voiceaccess.exe', 'safeexambrowser.exe',
  'safeexambrowser.client.exe', 'pickerhost.exe', 'consent.exe', 'credentialuibroker.exe', 'classguard', 'systemd', 'xorg', 'xwayland', 'dbus-daemon', 'dbus-broker', 'pipewire',
  'wireplumber', 'pulseaudio', 'gnome-shell', 'gnome-session-binary', 'gnome-control-center', 'gsd-xsettings', 'cinnamon',
  'cinnamon-session', 'nemo-desktop', 'plasmashell', 'kwin_x11', 'ksmserver', 'systemsettings', 'mate-session', 'mate-panel',
  'marco', 'caja', 'xfce4-session', 'xfce4-panel', 'xfwm4', 'xfdesktop', 'xfsettingsd', 'lxqt-session', 'lxqt-panel',
  'pcmanfm-qt', 'openbox', 'muffin', 'lightdm', 'gdm-x-session', 'sddm', 'ibus-daemon', 'fcitx5', 'orca', 'onboard',
  'at-spi-bus-launcher', 'at-spi2-registryd', 'speech-dispatcher',
  'xdg-desktop-portal-gtk', 'xdg-desktop-portal-gnome', 'xdg-desktop-portal-kde', 'zenity', 'nm-applet', 'polkit-gnome-authentication-agent-1',
  'bash', 'sh', 'dash', 'zsh', 'python3', 'sudo', 'su',
];
const NEVER_BLOCK = new Set([
  'org.classguard.mac', 'com.apple.finder', 'com.apple.dock', 'com.apple.loginwindow',
  'com.apple.systemuiserver', 'com.apple.controlcenter', 'com.apple.notificationcenterui',
  'com.apple.systempreferences', 'com.apple.VoiceOver', 'com.apple.KeyboardViewer',
  'com.apple.inputmethod.AssistiveControl', 'org.safeexambrowser.SafeExamBrowser',
  ...PC_NEVER_BLOCK,
].map(id => id.toLowerCase()));
const canBlock = (appId) => !NEVER_BLOCK.has(appId.toLowerCase());

// serial -> { studentId, seenAt, turn, wake, ask: { frame, apps, notice }, askedAt, apps, appsAt }
const macs = new Map();

const macOf = (serial) => {
  if (!macs.has(serial)) macs.set(serial, { studentId: null, seenAt: 0, wake: null, ask: {}, askedAt: {}, apps: null, appsAt: 0 });
  return macs.get(serial);
};
const connectedMacs = (studentId) =>
  [...macs.values()].filter(m => m.studentId === studentId && Date.now() - m.seenAt < CONNECTED_MS);
lockHistory.addSource(async (studentId) => {
  const serials = [...macs].filter(([, m]) => m.studentId === studentId && Date.now() - m.seenAt < CONNECTED_MS).map(([serial]) => serial);
  if (!serials.length) return [];
  const { rows } = await query(
    `SELECT 'mac_app' AS place, CASE system WHEN 'windows' THEN 'win' ELSE system END AS system, computer_name AS name, serial_number AS serial FROM mac_app_devices WHERE serial_number = ANY($1)`, [serials]);
  return rows;
});
const isConnected = (studentId) => connectedMacs(studentId).length > 0;

function wake(studentId) {
  for (const mac of macs.values()) if (mac.studentId === studentId) mac.wake?.();
}

// Asks a student's Macs for one picture of the screen, or for their open apps.
function ask(studentId, what) {
  for (const mac of connectedMacs(studentId)) {
    // A full picture also does for a small one.
    if (what.frame && mac.ask.frame !== 'full') mac.ask.frame = what.frame;
    if (what.apps) mac.ask.apps = true;
    for (const key of Object.keys(what)) mac.askedAt[key] = Date.now();
    mac.wake?.();
  }
}

// Shows a short message on one Mac, at most one a minute.
function notify(serial, text) {
  const mac = macs.get(serial);
  if (!mac || Date.now() - mac.seenAt > CONNECTED_MS || Date.now() - (mac.askedAt.notice || 0) < NOTICE_MS) return;
  mac.askedAt.notice = Date.now();
  mac.ask.notice = text;
  mac.wake?.();
}

const NOTHING = { lock: null, blocked_apps: [], chrome_only: false, test: null };
// A test without an end time. Computers that stay connected hear again every hour.
const OPEN_TEST_SECONDS = 3 * 3600;

// Besides Chrome, what stays open on this system during a lockdown test.
async function allowedInTests(system) {
  const { rows } = await query('SELECT app_id FROM lockdown_test_apps ORDER BY app_id');
  return [...new Set(rows.flatMap(r => idsFor(r.app_id, system)))];
}

// The list changed: computers in a test hear it now.
async function testAppsChanged() {
  const { rows } = await query("SELECT DISTINCT student_id FROM lockdown_sessions WHERE status = 'active'");
  rows.forEach(r => wake(r.student_id));
}

async function desiredState(serial) {
  const { rows: [mac] } = await query('SELECT never_cover, system FROM mac_app_devices WHERE serial_number = $1', [serial]);
  const user = await assignedUser(serial);
  if (!user || user.role !== 'student') return { studentId: null, ...NOTHING };
  if (mac?.never_cover || await includesNeverLocked([user.id])) return { studentId: user.id, ...NOTHING };
  const { rows: [lock] } = await query(
    `SELECT ${LOCK_ID} AS id, locked_by AS by, message, expires_at, CEIL(EXTRACT(EPOCH FROM expires_at - NOW()))::int AS seconds
     FROM mac_screen_locks WHERE student_id = $1 AND expires_at > NOW()`, [user.id]
  );
  const { rows: blocks } = await query(
    `SELECT app_id AS id, MAX(app_name) AS name, MAX(expires_at) AS expires_at,
            CEIL(EXTRACT(EPOCH FROM MAX(expires_at) - NOW()))::int AS seconds
     FROM mac_app_blocks WHERE student_id = $1 AND expires_at > NOW() GROUP BY app_id ORDER BY app_id`, [user.id]
  );
  const system = mac?.system || 'mac';
  const { rows: [config] } = await query(
    `SELECT chrome_only FROM ${system === 'mac' ? 'mac_app_config' : 'pc_app_config'}`);
  const { rows: [session] } = await query(
    `SELECT id, ends_at, CEIL(EXTRACT(EPOCH FROM ends_at - NOW()))::int AS seconds FROM lockdown_sessions
     WHERE student_id = $1 AND status = 'active' AND (ends_at IS NULL OR ends_at > NOW()) ORDER BY started_at DESC LIMIT 1`, [user.id]
  );
  const test = session ? {
    id: session.id, seconds: session.seconds ?? OPEN_TEST_SECONDS, allowed_apps: await allowedInTests(system),
    expires_at: session.ends_at || Math.floor(Date.now() / 3_600_000),
  } : null;
  // Passive mode stops what happens by itself, not what a teacher started.
  const blockedHere = blocks.flatMap(b => idsFor(b.id, system).map(id => ({ ...b, id })));
  // Apps from before `test` close only other browsers during a lockdown test.
  const chromeOnly = !!test || (config.chrome_only && !(await isOn(user.id)));
  return { studentId: user.id, lock: lock || null, blocked_apps: blockedHere, chrome_only: chromeOnly, test };
}

const revision = ({ lock, blocked_apps, chrome_only, test }) =>
  crypto.createHash('sha256').update(JSON.stringify([
    lock && [lock.id, lock.by, lock.message, lock.expires_at], blocked_apps.map(b => [b.id, b.name, b.expires_at]), chrome_only,
    test && [test.id, test.expires_at, test.allowed_apps],
  ])).digest('hex').slice(0, 16);

// Resolves with what to tell the Mac, or null when the Mac hung up (`closed` is
// a promise for that) or has asked again since.
async function waitForChange(serial, known, closed, waitMs = WAIT_MS) {
  const mac = macOf(serial);
  const until = Date.now() + waitMs;
  const turn = Symbol('request');
  const previous = mac.wake;
  mac.turn = turn;
  previous?.();
  let gone = false;
  closed.then(() => { gone = true; if (mac.turn === turn) mac.wake?.(); });
  for (;;) {
    // Listening starts before reading, so a change in between isn't missed.
    let changed;
    const change = new Promise(resolve => { changed = resolve; });
    mac.wake = changed;
    const state = await desiredState(serial);
    mac.studentId = state.studentId;
    mac.seenAt = Date.now();
    if (gone || mac.turn !== turn) return null;
    const rev = revision(state);
    const left = until - Date.now();
    if (rev !== known || mac.ask.frame || mac.ask.apps || mac.ask.notice || left <= 0) {
      const wanted = mac.ask;
      mac.ask = {};
      const strip = ({ expires_at, ...rest }) => rest;
      return {
        rev, lock: state.lock && strip(state.lock), blocked_apps: state.blocked_apps.map(strip), chrome_only: state.chrome_only,
        test: state.test && strip(state.test),
        send_screen: wanted.frame || null, send_apps: !!wanted.apps,
        notice: wanted.notice || null,
      };
    }
    let timer;
    await Promise.race([change, new Promise(resolve => { timer = setTimeout(resolve, left); })]);
    clearTimeout(timer);
    if (gone || mac.turn !== turn) return null;
  }
}

const clean = (v, max) => (typeof v === 'string' ? v.replace(/\p{Cc}/gu, '').trim().slice(0, max) : '');

// What a Mac sends back. Only what was asked for in the last half minute is
// used, so a Mac can't push pictures nobody is watching.
function receive(serial, { screen, apps }) {
  const mac = macs.get(serial);
  if (!mac?.studentId) return;
  const asked = (what) => Date.now() - (mac.askedAt[what] || 0) < ASK_MS;
  if (typeof screen?.data_url === 'string' && asked('frame')
      && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(screen.data_url)) {
    events.emit('student:liveview_frame', {
      studentId: mac.studentId, dataUrl: screen.data_url, url: null, title: null, capturedAt: new Date().toISOString(),
      size: screen.size === 'thumb' ? 'thumb' : 'full', tabs: null, source: 'mac',
    });
  }
  if (Array.isArray(apps) && asked('apps')) {
    mac.apps = apps.slice(0, MAX_APPS)
      .map(a => ({ id: clean(a?.id, 200), name: clean(a?.name, 100) || clean(a?.id, 100) }))
      .filter(a => a.id && canBlock(a.id));
    mac.appsAt = Date.now();
    events.emit('mac:apps', serial);
  }
}

// The apps open right now on these students' Macs: [{ id, name, students }].
async function openApps(studentIds, waitMs = 4000) {
  const askedAt = Date.now();
  const targets = studentIds.flatMap(connectedMacs);
  for (const id of studentIds) ask(id, { apps: true });
  const answered = () => targets.every(m => m.appsAt >= askedAt);
  if (!answered()) {
    await new Promise(resolve => {
      const done = () => { clearTimeout(timer); events.off('mac:apps', check); resolve(); };
      const check = () => { if (answered()) done(); };
      const timer = setTimeout(done, waitMs);
      events.on('mac:apps', check);
    });
  }
  const apps = new Map();
  for (const mac of targets) {
    if (Date.now() - mac.appsAt > APPS_KEPT_MS) continue;
    for (const app of mac.apps || []) {
      // The same app on another system is listed once.
      const id = mainId(app.id);
      if (!apps.has(id)) apps.set(id, { name: app.name, students: new Set() });
      apps.get(id).students.add(mac.studentId);
    }
  }
  return [...apps].map(([id, a]) => ({ id, name: a.name, students: a.students.size }))
    .sort((a, b) => b.students - a.students || a.name.localeCompare(b.name));
}

async function lock(studentId, message, lockedBy = null) {
  await query(
    `INSERT INTO mac_screen_locks (student_id, message, locked_by, expires_at) VALUES ($1, $2, $3, NOW() + make_interval(mins => $4))
     ON CONFLICT (student_id) DO UPDATE SET message = EXCLUDED.message, locked_by = EXCLUDED.locked_by, locked_at = NOW(), expires_at = EXCLUDED.expires_at`,
    [studentId, clean(message, 300) || null, clean(lockedBy, 100) || null, LOCK_MINUTES]
  );
  wake(studentId);
}

async function unlock(studentId) {
  await query('DELETE FROM mac_screen_locks WHERE student_id = $1', [studentId]);
  wake(studentId);
}

async function blockApp({ studentIds, classId, appId, appName, minutes, userId }) {
  await query(
    `INSERT INTO mac_app_blocks (student_id, class_id, app_id, app_name, blocked_by, expires_at)
     SELECT s, $2, $3, $4, $5, NOW() + make_interval(mins => $6) FROM unnest($1::uuid[]) s
     ON CONFLICT (student_id, class_id, app_id) DO UPDATE SET
       app_name = EXCLUDED.app_name, blocked_by = EXCLUDED.blocked_by, created_at = NOW(), expires_at = EXCLUDED.expires_at`,
    [studentIds, classId, appId, appName, userId, minutes]
  );
  studentIds.forEach(wake);
}

// Without appId, everything this class blocked. Without studentIds, for everyone.
async function unblockApps({ classId, appId = null, studentIds = null }) {
  const { rows } = await query(
    `DELETE FROM mac_app_blocks WHERE class_id = $1 AND ($2::text IS NULL OR app_id = $2)
       AND ($3::uuid[] IS NULL OR student_id = ANY($3)) RETURNING student_id`, [classId, appId, studentIds]
  );
  [...new Set(rows.map(r => r.student_id))].forEach(wake);
}

async function prune() {
  await query('DELETE FROM mac_screen_locks WHERE expires_at <= NOW()');
  await query('DELETE FROM mac_app_blocks WHERE expires_at <= NOW()');
  for (const [serial, mac] of macs) if (Date.now() - mac.seenAt > 10 * 60_000) macs.delete(serial);
}

// The same Lock and Unlock that go to Chrome. In order, so that a quick unlock
// can't be overtaken by the lock before it.
let last = Promise.resolve();
const inOrder = (work) => {
  last = last.then(work).catch(err => console.error('[mac-control]', err.message));
  return last;
};
events.on('teacher:lock_request', ({ studentId, message, lockedBy, targetPath, allowPulse }) => {
  // ClassPulse locks students to its own page, which they need Chrome for.
  if (studentId && !targetPath && !allowPulse) inOrder(() => lock(studentId, message, lockedBy));
});
events.on('teacher:unlock_request', ({ studentId }) => { if (studentId) inOrder(() => unlock(studentId)); });
// A lockdown test that starts or ends.
events.on('policy:updated', ({ studentId }) => { if (studentId) wake(studentId); });
events.on('admin:liveview_request', ({ studentId, size }) => ask(studentId, { frame: size === 'thumb' ? 'thumb' : 'full' }));

module.exports = {
  LOCK_ID, canBlock, clean, isConnected, waitForChange, receive, openApps, lock, unlock, blockApp, unblockApps, notify, prune, testAppsChanged,
};
