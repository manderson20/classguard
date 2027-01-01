// Every lock a teacher put on a student's screen, how it ended, and every
// override code that was typed: one history, for looking into what happened.
// Only added to here. There is no way in ClassGuard to change or delete an
// entry, and it is deleted after a year.
//
// It listens to the same events that lock and unlock Chrome (sockets/index.js)
// and Macs (macControl.js), so it covers every way to lock a student.
const { query } = require('../db');
const { noFormula } = require('./spreadsheet');
const redis  = require('../redis');
const { personIn } = require('./places');
const events = require('../events');
const { includesNeverLocked } = require('./neverLocked');
const schoolTime = require('./schoolTime');

const KEEP_DAYS = 365;
const PAGE      = 50;
const SYSTEMS   = { cros: 'Chromebook', win: 'Windows PC', mac: 'Mac', linux: 'Linux PC' };
const ENDINGS   = ['teacher', 'override', 'class_ended', 'classpulse', 'again', 'unknown'];

// Where a student is connected right now: functions of a student id that
// resolve to [{ place, system, name, serial, ip }]. Chrome's is added by
// sockets/index.js and the Mac app's by macControl.js.
const sources = [];
const addSource = (find) => sources.push(find);

async function devicesOf(studentId) {
  const found = await Promise.all(sources.map(find => Promise.resolve(find(studentId)).catch(() => [])));
  return found.flat().slice(0, 10);
}

// What is known about the device that has this address, if it's this student's.
async function deviceAt(ip, studentId) {
  const seen = JSON.parse(await redis.get(`device:${ip}`).catch(() => null) || 'null');
  if (!seen?.deviceId || seen.studentId !== studentId) return { name: null, serial: null };
  const { rows: [device] } = await query(
    `SELECT COALESCE(i.device_name, d.hostname) AS name, i.serial_number AS serial FROM devices d
     LEFT JOIN LATERAL (
       SELECT device_name, serial_number FROM integration_devices WHERE EXISTS (
         SELECT 1 FROM unnest(mac_addresses) m
         WHERE regexp_replace(lower(m), '[^0-9a-f]', '', 'g') = regexp_replace(lower(d.device_identifier), '[^0-9a-f]', '', 'g'))
       LIMIT 1) i ON true
     WHERE d.id = $1`, [seen.deviceId]
  );
  return device || { name: null, serial: null };
}

// From the browser's own description of itself.
const systemOf = (userAgent = '') =>
  (/CrOS/.test(userAgent) ? 'cros' : /Windows/.test(userAgent) ? 'win' : /Mac OS X|Macintosh/.test(userAgent) ? 'mac' : /Linux/.test(userAgent) ? 'linux' : null);

async function began({ studentId, message, staffId = null, adminId = null, classId = null, allowPulse = false }) {
  if (!studentId || await includesNeverLocked([studentId])) return;
  // ClassPulse sends its lock again to students who come back to the page.
  if (allowPulse) {
    const { rows } = await query(
      `SELECT 1 FROM screen_lock_history WHERE student_id = $1 AND ended_at IS NULL AND classpulse AND message IS NOT DISTINCT FROM $2`,
      [studentId, message || null]);
    if (rows.length) return;
  }
  const at = new Date();
  const devices = await devicesOf(studentId);
  await ended({ studentId, how: 'again', staffId, at });
  await query(
    `INSERT INTO screen_lock_history (student_id, staff_id, admin_id, class_id, class_name, classpulse, message, devices, locked_at)
     VALUES ($1, $2, $3, $4, (SELECT name FROM classes WHERE id = $4), $5, $6, $7, $8)`,
    [studentId, staffId, adminId, classId, !!allowPulse, message ? String(message).slice(0, 1000) : null, JSON.stringify(devices), at]
  );
}

const ended = ({ studentId, how = 'unknown', staffId = null, adminId = null, at = new Date() }) => query(
  `UPDATE screen_lock_history SET ended_at = GREATEST($2, locked_at), ended_how = $3, ended_by = $4, ended_admin_id = $5
   WHERE student_id = $1 AND ended_at IS NULL`, [studentId, at, ENDINGS.includes(how) ? how : 'unknown', staffId, adminId]);

// One after the other, so that an unlock can't be saved before its lock.
let last = Promise.resolve();
const inOrder = (work) => {
  last = last.then(work).catch(err => console.error('[lock-history]', err.message));
  return last;
};
events.on('teacher:lock_request',   (lock) => { inOrder(() => began(lock)); });
events.on('teacher:unlock_request', (unlock) => { if (unlock.studentId) inOrder(() => ended(unlock)); });
const settled = () => last;

const name = (u) => `COALESCE(${u}.full_name, ${u}.email)`;
// $1 student, $2 and $3 from and until, $4 the student's name, $5 a staff
// member's name, $6 how many, $7 how many to skip.
const listSql = (reach) => `
  SELECT * FROM (
    SELECT 'lock' AS kind, h.id, h.locked_at AS at, h.student_id, ${name('k')} AS student, ${name('s')} AS staff, ${name('a')} AS admin,
           h.class_name, h.classpulse, h.message, h.devices, h.ended_at, h.ended_how, ${name('e')} AS ended_by, ${name('ea')} AS ended_admin,
           NULL::text AS screen, NULL::boolean AS ok, NULL::timestamptz AS received_at
    FROM screen_lock_history h
    LEFT JOIN users k ON k.id = h.student_id LEFT JOIN users s ON s.id = h.staff_id LEFT JOIN users a ON a.id = h.admin_id
    LEFT JOIN users e ON e.id = h.ended_by LEFT JOIN users ea ON ea.id = h.ended_admin_id
    UNION ALL
    SELECT 'code', l.id, l.used_at, l.student_id, ${name('k')}, ${name('s')}, NULL, NULL, false, NULL,
           jsonb_build_array(jsonb_build_object('place', l.place, 'system', l.system, 'name', COALESCE(l.device_name, d.computer_name),
             'serial', l.serial_number, 'ip', l.ip)),
           NULL, NULL, NULL, NULL, l.screen, l.ok, l.received_at
    FROM staff_override_log l
    LEFT JOIN users k ON k.id = l.student_id LEFT JOIN users s ON s.id = l.staff_id
    LEFT JOIN mac_app_devices d USING (serial_number)
  ) x
  WHERE ($1::uuid IS NULL OR student_id = $1)
    AND ($2::timestamptz IS NULL OR at >= $2) AND ($3::timestamptz IS NULL OR at < $3)
    AND ($4::text IS NULL OR student ILIKE $4)
    AND ($5::text IS NULL OR concat_ws('|', staff, admin, ended_by, ended_admin) ILIKE $5)
    AND ${reach}
  ORDER BY at DESC, id LIMIT $6 OFFSET $7`;

const like = (text) => (typeof text === 'string' && text.trim() ? `%${text.trim().slice(0, 100).replace(/[\\%_]/g, '\\$&')}%` : null);
const time = (text) => { const at = new Date(text); return text && !isNaN(at) ? at : null; };

// places: only students in these places (services/places.js), or undefined for all.
async function list({ student_id: studentId, from, until, student, staff, page = 1 }, limit = PAGE, places) {
  const values = [
    studentId || null, time(from), time(until), like(student), like(staff), limit + 1, (Math.max(1, parseInt(page, 10) || 1) - 1) * limit,
  ];
  const { rows } = await query(listSql(places === undefined ? 'true' : personIn(places, 'x.student_id', values)), values);
  return { entries: rows.slice(0, limit), more: rows.length > limit };
}

const ENDING_WORDS = {
  teacher: 'Unlocked', override: 'Override code', class_ended: 'Class ended', classpulse: 'ClassPulse lock ended',
  again: 'Locked again', unknown: 'Not recorded',
};
const person = (who, admin) => (admin ? `${who || 'Unknown'} (${admin} viewing as them)` : who || '');
const place  = (d) => [d.name, d.serial, SYSTEMS[d.system], d.place === 'mac_app' ? 'ClassGuard app' : 'Chrome', d.ip].filter(Boolean).join(' / ');

async function csv(filters, places) {
  const { entries } = await list({ ...filters, page: 1 }, 20_000, places);
  // Messages and names are typed by people, and a spreadsheet would run "=...".
  const cell = v => `"${noFormula(v).replace(/"/g, '""')}"`;
  const at = (t) => (t ? schoolTime.formatDateTime(t) : '');
  return '\uFEFF' + [
    ['When', 'What', 'Student', 'Staff member', 'Class', 'Message', 'Devices', 'Ended', 'How it ended', 'Ended by'],
    ...entries.map(e => [
      at(e.at),
      e.kind === 'lock' ? 'Screen locked' : !e.ok ? 'Wrong code' : e.screen === 'setup' ? 'Code used on setup screen' : 'Override code used',
      e.student, person(e.staff, e.admin), e.class_name, e.message, e.devices.map(place).join('; '),
      at(e.ended_at), e.kind === 'lock' ? (ENDING_WORDS[e.ended_how] || 'Still locked') : '', person(e.ended_by, e.ended_admin),
    ]),
  ].map(row => row.map(cell).join(',')).join('\r\n');
}

const prune = () => query('DELETE FROM screen_lock_history WHERE locked_at < NOW() - make_interval(days => $1)', [KEEP_DAYS]);

module.exports = { addSource, deviceAt, systemOf, list, csv, prune, settled };
