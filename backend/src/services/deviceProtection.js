// Student Chromebooks and Macs that ClassGuard isn't working on, and why.
//
// What Google Admin and Mosyle know about a device is compared with what
// ClassGuard hears from it: the extension on a Chromebook (chrome_devices) and
// the app on a Mac (mac_app_devices). Staff devices are left out, because they
// aren't meant to be filtered the same way.
const { query } = require('../db');
const redis = require('../redis');
const schoolTime = require('./schoolTime');
const { getOuRoleRules } = require('./google');
const { ouRules, neverLockedMacSql } = require('./neverLocked');
const { currentState } = require('./dryRun');
const macApp = require('./macApp');

const DAY = 86_400_000;
const IDLE_DAYS = 14;
// The other Chromebooks get this long to update the extension before one that
// never reported, or has an older version, counts as a problem.
const GRACE_MS = 3 * DAY;
// Mosyle hears from a sleeping Mac too, so a small gap says nothing.
const MAC_GAP_MS = 2 * DAY;
const FILTER_GAP_MS = 10 * 60_000;
// An account on more devices than this enrolled them or runs a cart. It says
// nothing about who uses one.
const SHARED_FROM = 4;
const SAVE_EVERY_S = 300;

const isOlder = (a, b) => !!a && !!b && a.localeCompare(b, 'en', { numeric: true }) < 0;
const time = value => (value ? new Date(value).getTime() : 0);

// --- From Chrome --------------------------------------------------------------------
// With every heartbeat, and saved once in a while.
async function sawChromebook({ deviceId, version, userId }) {
  if (typeof deviceId !== 'string' || !/^[\w-]{8,100}$/.test(deviceId)) return;
  const ext = /^\d+(\.\d+){1,3}$/.test(version) ? version : null;
  if (!await redis.set(`classguard:chrome-device:${deviceId}:${ext}:${userId}`, '1', 'EX', SAVE_EVERY_S, 'NX')) return;
  await query(
    `INSERT INTO chrome_devices (device_id, user_id, extension_version) VALUES ($1, $2, $3)
     ON CONFLICT (device_id) DO UPDATE SET user_id = EXCLUDED.user_id, last_seen_at = NOW(), extension_version = EXCLUDED.extension_version,
       version_since = CASE WHEN chrome_devices.extension_version IS DISTINCT FROM EXCLUDED.extension_version THEN NOW() ELSE chrome_devices.version_since END`,
    [deviceId, userId, ext]);
}

// --- Chromebooks ----------------------------------------------------------------------
// Devices Google no longer returns keep their row, so an old one doesn't count.
const CHROMEBOOKS = `
  WITH books AS (
    SELECT d.*, LOWER(d.assigned_email) AS email, COUNT(*) OVER (PARTITION BY LOWER(d.assigned_email)) AS shared
    FROM integration_devices d
    WHERE d.source = 'google_admin' AND d.status = 'ACTIVE'
      AND d.synced_at > (SELECT MAX(synced_at) FROM integration_devices WHERE source = 'google_admin') - INTERVAL '2 days')
  SELECT b.external_id AS id, b.serial_number AS serial, b.device_name AS name, b.device_model AS model, b.last_seen,
         b.raw_data->>'orgUnitPath' AS ou,
         (SELECT MAX(t->>'date') FROM jsonb_array_elements(CASE jsonb_typeof(b.raw_data->'activeTimeRanges') WHEN 'array' THEN b.raw_data->'activeTimeRanges' ELSE '[]' END) t
          WHERE (t->>'activeTime')::bigint >= 300000) AS used_on,
         c.extension_version AS version, c.version_since, c.first_seen_at, c.last_seen_at AS seen,
         COALESCE(a.id, r.id) AS user_id, COALESCE(a.full_name, a.email, r.full_name, r.email) AS person, COALESCE(a.role, r.role) AS role
  FROM books b
  LEFT JOIN chrome_devices c ON c.device_id = b.external_id
  LEFT JOIN users a ON LOWER(a.email) = b.email AND a.is_active AND b.shared < ${SHARED_FROM}
  LEFT JOIN LATERAL (
    SELECT u.* FROM jsonb_array_elements(CASE jsonb_typeof(b.raw_data->'recentUsers') WHEN 'array' THEN b.raw_data->'recentUsers' ELSE '[]' END) WITH ORDINALITY AS x(v, n)
    JOIN users u ON LOWER(u.email) = LOWER(x.v->>'email') ORDER BY n LIMIT 1) r ON true`;

// The role a device's organizational unit stands for, or null when no rule names it.
function roleOfOu(ou, rules) {
  const [rule] = rules.filter(r => ou && (ou === r.ouPrefix || ou.startsWith(`${r.ouPrefix.replace(/\/$/, '')}/`)))
    .sort((a, b) => b.ouPrefix.length - a.ouPrefix.length);
  return rule?.role || null;
}

// seenDay: the last day it reported here, on the school's calendar. Google counts
// use by the day, so days are what can be compared.
function checkChromebook(d, { now, idleMs, judgeFrom, current, seenDay, judgeDay }) {
  const reasons = [];
  const used = d.used_on ? time(`${d.used_on}T12:00:00Z`) : time(d.last_seen);
  if (now - Math.max(used, time(d.seen)) > idleMs) return { reasons: ['idle'], used };
  if (!d.seen) {
    // Used on a day when the extension could already have said so.
    if (!d.used_on || !judgeFrom || now < judgeFrom || d.used_on < judgeDay) return { reasons, used, waiting: true };
    return { reasons: ['never_seen'], used };
  }
  if (d.used_on && d.used_on > seenDay) reasons.push('stopped');
  if (current && isOlder(d.version, current.version) && now - current.since > GRACE_MS) reasons.push('old_version');
  return { reasons, used };
}

async function chromebooks({ now, idleMs }) {
  const [{ rows }, rules, zone, { rows: [first] }, { rows: versions }] = await Promise.all([
    query(CHROMEBOOKS), getOuRoleRules(), schoolTime.getTimeZone(),
    query('SELECT MIN(first_seen_at) AS at FROM chrome_devices'),
    query('SELECT extension_version AS version, MIN(version_since) AS since FROM chrome_devices WHERE extension_version IS NOT NULL GROUP BY 1'),
  ]);
  const judgeFrom = first.at ? time(first.at) + GRACE_MS : null;
  const day = at => schoolTime.clock(new Date(at), zone).date;
  const newest = versions.sort((a, b) => (isOlder(a.version, b.version) ? 1 : -1))[0];
  const shared = {
    now, idleMs, judgeFrom, judgeDay: judgeFrom && day(judgeFrom),
    current: newest && { version: newest.version, since: time(newest.since) },
  };
  return {
    judgeFrom,
    devices: rows.map(d => {
      const role = d.role || roleOfOu(d.ou, rules);
      return {
        kind: 'chromebook', id: d.id, serial: d.serial, name: d.name, model: d.model, user_id: d.user_id, person: d.person,
        owner: !role ? 'unknown' : role === 'student' ? 'student' : 'staff', version: d.version, seen_at: d.seen,
        ...checkChromebook(d, { ...shared, seenDay: d.seen && day(d.seen) }),
      };
    }),
  };
}

// --- Macs -------------------------------------------------------------------------------
const MACS = `
  WITH mosyle AS (
    SELECT UPPER(serial_number) AS serial, device_name, device_model, last_seen FROM integration_devices
    WHERE source = 'mosyle' AND os_type = 'macOS' AND serial_number IS NOT NULL
      AND synced_at > (SELECT MAX(synced_at) FROM integration_devices WHERE source = 'mosyle') - INTERVAL '2 days'),
  macs AS (SELECT serial FROM mosyle UNION SELECT UPPER(serial_number) FROM mac_app_devices WHERE system = 'mac')
  SELECT s.serial, COALESCE(m.computer_name, y.device_name) AS name, y.device_model AS model, y.last_seen AS mdm_seen,
         m.serial_number IS NOT NULL AS has_app, m.app_version AS version, m.screen_recording, m.location_status, m.never_cover,
         m.last_seen_at AS seen, m.site_filter_seen_at, u.id AS user_id, u.full_name, u.email, u.role,
         ${neverLockedMacSql('s.serial', '$1')} AS never_locked
  FROM macs s
  LEFT JOIN mosyle y USING (serial)
  LEFT JOIN mac_app_devices m ON UPPER(m.serial_number) = s.serial AND m.system = 'mac'
  LEFT JOIN LATERAL (
    SELECT u.* FROM integration_devices d JOIN users u ON LOWER(u.email) = LOWER(d.assigned_email)
    WHERE UPPER(d.serial_number) = s.serial AND u.is_active
    ORDER BY (u.role = 'student') DESC, (d.source = 'mosyle') DESC LIMIT 1) u ON true`;

function checkMac(d, { now, idleMs, config, latest }) {
  const used = Math.max(time(d.mdm_seen), time(d.seen));
  if (now - used > idleMs) return { reasons: ['idle'], used };
  if (!d.has_app) return { reasons: ['no_app'], used };
  const reasons = [];
  if (time(d.mdm_seen) - time(d.seen) > MAC_GAP_MS) reasons.push('stopped');
  if (isOlder(d.version, latest)) reasons.push('old_version');
  if (d.screen_recording === false) reasons.push('screen_recording');
  if ((config.gate_location || config.location_mode === 'always') && d.location_status && d.location_status !== 'granted') reasons.push('location');
  if (config.site_filter && time(d.seen) - time(d.site_filter_seen_at) > FILTER_GAP_MS) reasons.push('site_filter');
  return { reasons, used };
}

async function macs({ now, idleMs }) {
  const [{ rows }, { rows: [config] }] = await Promise.all([
    query(MACS, [await ouRules()]), query('SELECT gate_location, location_mode, site_filter FROM mac_app_config')]);
  return {
    siteFilter: config.site_filter,
    devices: rows.map(d => ({
      kind: 'mac', id: d.serial, serial: d.serial, name: d.name, model: d.model, user_id: d.user_id, person: d.full_name || d.email,
      owner: d.never_cover || d.never_locked ? 'staff' : !d.role ? 'unknown' : d.role === 'student' ? 'student' : 'staff',
      version: d.version, seen_at: d.seen, ...checkMac(d, { now, idleMs, config, latest: macApp.release?.version }),
    })),
  };
}

// --- The page ----------------------------------------------------------------------------
const row = ({ owner: _owner, waiting: _waiting, used, ...d }) => ({ ...d, used_at: used ? new Date(used) : null });

// Problems come before devices that are only lying in a drawer.
async function overview({ idleDays = IDLE_DAYS, now = Date.now() } = {}) {
  const days = Math.min(Math.max(parseInt(idleDays, 10) || IDLE_DAYS, 3), 365);
  const when = { now, idleMs: days * DAY };
  const [chrome, mac, passive, { rows: schools }] = await Promise.all([
    chromebooks(when), macs(when), currentState(),
    query(`SELECT us.user_id, array_agg(DISTINCT s.name ORDER BY s.name) AS names FROM user_schools us JOIN schools s ON s.id = us.school_id WHERE s.is_active GROUP BY 1`),
  ]);
  const schoolsOf = new Map(schools.map(s => [s.user_id, s.names]));
  const all = [...chrome.devices, ...mac.devices].map(d => ({ ...d, schools: schoolsOf.get(d.user_id) || [] }));
  const totals = (kind) => {
    const mine = all.filter(d => d.kind === kind && d.owner === 'student');
    return {
      students: mine.length, idle: mine.filter(d => d.reasons.includes('idle')).length, waiting: mine.filter(d => d.waiting).length,
      problems: mine.filter(d => d.reasons.length && !d.reasons.includes('idle')).length,
      staff: all.filter(d => d.kind === kind && d.owner === 'staff').length,
    };
  };
  const byUse = (a, b) => a.reasons.includes('idle') - b.reasons.includes('idle') || b.used - a.used;
  return {
    idle_days: days, passive: !!passive, site_filter: mac.siteFilter, chromebooks_from: chrome.judgeFrom && new Date(chrome.judgeFrom),
    chromebook: totals('chromebook'), mac: totals('mac'),
    devices: all.filter(d => d.owner === 'student' && d.reasons.length).sort(byUse).map(row),
    unknown: all.filter(d => d.owner === 'unknown' && !d.reasons.includes('idle')).sort(byUse).map(row),
  };
}

async function counts() {
  const { chromebook, mac } = await overview();
  return { chromebooks_unprotected: chromebook.problems, macs_unprotected: mac.problems };
}

module.exports = { sawChromebook, overview, counts, checkChromebook, checkMac, roleOfOu };
