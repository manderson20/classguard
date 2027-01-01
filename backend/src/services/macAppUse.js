// Which apps are used on Macs and PCs, when and for how long. The ClassGuard app counts
// the app in front while someone is using the Mac, and which others are open
// behind it. It sends totals per day and the times.
//   - Background time never adds to screen time.
//   - Times when someone was using the Mac also go to screen_time_intervals.
//   - Each school picks when: all the time, school hours or off.
//   - Only counted from a Mac that proves who it is with its own key.
//   - Staff Macs aren't recorded.
const crypto = require('crypto');
const { query, withTransaction } = require('../db');
const { getIdleMinutes, WATCHING_MINUTES } = require('./screenTimeIdle');
const { clock, getTimeZone } = require('./schoolTime');

const MODES         = ['always', 'school_hours', 'off'];
const MAX_ENTRIES   = 200;
const MAX_AGE_DAYS  = 31;
const DAY_S         = 86_400;
// The Mac sends a long session in parts of about 10 minutes.
const MAX_SESSION_S = 3600;
// Parts closer together than this are one session. The Mac app uses the same.
const JOIN_S        = 60;

// The key a Mac made for itself: 64 hex characters. Only its hash is kept.
const hashDeviceKey = (key) =>
  (typeof key === 'string' && /^[0-9a-f]{64}$/.test(key) ? crypto.createHash('sha256').update(key).digest('hex') : null);

const clean = (v, max) => (typeof v === 'string' ? v.replace(/\p{Cc}/gu, '').trim().slice(0, max) : '');

// Sessions with believable times, oldest first.
const parseSessions = (value, now) => (Array.isArray(value) ? value.slice(0, MAX_ENTRIES) : [])
  .filter(s => Number.isInteger(s?.start) && Number.isInteger(s.end) && s.end > s.start && s.end - s.start <= MAX_SESSION_S
    && s.end <= now / 1000 + 120 && s.start >= now / 1000 - (MAX_AGE_DAYS + 1) * DAY_S)
  .map(({ day, id, start, end }) => ({ day, id: clean(id, 200), start, end }))
  .sort((a, b) => a.start - b.start);

const isSeconds = (v) => Number.isInteger(v) && v >= 0 && v <= DAY_S;

// { batch, entries, sessions, active } as sent by a Mac, or null. One bad entry is dropped by
// itself: refusing the batch would make the Mac send it forever.
function parseBatch(value, now = Date.now()) {
  const batch = clean(value?.batch, 64);
  if (!batch || !Array.isArray(value.entries)) return null;
  const totals = new Map();
  const isDay = (value) => {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
    // A day's leeway each way, because the Mac's day isn't the server's.
    return day < now + DAY_S * 1000 && day >= now - (MAX_AGE_DAYS + 1) * DAY_S * 1000
      && new Date(day).toISOString().slice(0, 10) === value;
  };
  for (const e of value.entries.slice(0, MAX_ENTRIES)) {
    const id = clean(e?.id, 200);
    const more = e?.background_seconds ?? 0;
    if (!id || !isDay(e.day) || !isSeconds(e.seconds) || !isSeconds(more) || !(e.seconds || more)) continue;
    const key = `${e.day} ${id}`;
    const sum = totals.get(key) || { seconds: 0, background: 0 };
    totals.set(key, {
      day: e.day, id, name: clean(e.name, 100) || id,
      seconds: Math.min(DAY_S, sum.seconds + e.seconds), background: Math.min(DAY_S, sum.background + more),
    });
  }
  return {
    batch, entries: [...totals.values()],
    sessions: parseSessions(value.sessions, now).filter(s => s.id && isDay(s.day)),
    active: parseSessions(value.active, now),
  };
}

// Who uses this device. On a Windows or Linux PC that's whoever is signed in, if
// ClassGuard knows them. Otherwise it's who the device is assigned to, unless
// it's surely someone else: a teacher on a student's PC must not be locked. Like
// neverLocked.js, a student wins when the MDM and the inventory disagree.
async function assignedUser(serial) {
  const { rows: [pc] } = await query(
    `SELECT d.signed_in_other, u.id, u.role FROM mac_app_devices d LEFT JOIN users u ON u.id = d.signed_in_user_id AND u.is_active
     WHERE d.serial_number = $1 AND d.system <> 'mac'`, [serial]
  );
  if (pc?.id) return { id: pc.id, role: pc.role };
  if (pc?.signed_in_other) return null;
  const { rows: [user] } = await query(
    `SELECT u.id, u.role FROM integration_devices d JOIN users u ON LOWER(u.email) = LOWER(d.assigned_email)
     WHERE UPPER(d.serial_number) = $1 AND u.is_active
     ORDER BY (u.role = 'student') DESC, (d.source = 'mosyle') DESC LIMIT 1`, [serial]
  );
  return user || null;
}

// School hours for each weekday (0 = Sunday), from the bell schedule the
// student follows. The Mac compares them with its own clock, so they also work
// offline and don't depend on this server's time zone.
async function schoolHours(userId) {
  const { rows } = await query(
    `WITH picked AS (
       SELECT COALESCE(
         (SELECT ba.schedule_id FROM bell_schedule_assignments ba, users u
          WHERE u.id = $1 AND ba.target_type = COALESCE((SELECT value FROM settings WHERE key = 'bell_schedule_match_mode'), 'grade_level')
            AND CASE ba.target_type
              WHEN 'ou' THEN u.google_ou = ba.target_ou OR starts_with(u.google_ou, rtrim(ba.target_ou, '/') || '/')
              ELSE ba.target_grade_level = u.grade_level END
          ORDER BY LENGTH(ba.target_ou) DESC NULLS LAST LIMIT 1),
         (SELECT id FROM bell_schedules WHERE is_default LIMIT 1)) AS id)
     SELECT day::int, to_char(MIN(p.start_time), 'HH24:MI') AS start, to_char(MAX(p.end_time), 'HH24:MI') AS "end"
     FROM bell_schedule_periods p JOIN picked ON p.schedule_id = picked.id, unnest(p.days_of_week) AS day
     GROUP BY day ORDER BY day`, [userId]
  );
  return rows;
}

// Without a bell schedule, Monday to Friday from 7:00 to 17:00.
async function isSchoolTime(userId, at = new Date()) {
  const hours = await schoolHours(userId);
  const now = clock(at, await getTimeZone());
  if (!hours.length) return now.day >= 1 && now.day <= 5 && now.time >= '07:00' && now.time < '17:00';
  return hours.some(h => h.day === now.day && now.time >= h.start && now.time < h.end);
}

// The parts of one long session become one row again.
async function saveScreenTime(client, serial, userId, active, system) {
  for (const { start, end } of active) {
    const { rowCount } = await client.query(
      `UPDATE screen_time_intervals SET ended_at = GREATEST(ended_at, to_timestamp($4)), last_heartbeat_at = GREATEST(ended_at, to_timestamp($4))
       WHERE id = (SELECT id FROM screen_time_intervals
         WHERE student_id = $1 AND source = $5 AND serial_number = $2
           AND started_at <= to_timestamp($3) AND ended_at >= to_timestamp($3) - make_interval(secs => ${JOIN_S})
         ORDER BY started_at DESC LIMIT 1)`, [userId, serial, start, end, system]
    );
    if (rowCount) continue;
    await client.query(
      `INSERT INTO screen_time_intervals (student_id, source, device_type, serial_number, started_at, ended_at, last_heartbeat_at)
       VALUES ($1, $5, $5, $2, to_timestamp($3), to_timestamp($4), to_timestamp($4))`, [userId, serial, start, end, system]
    );
  }
}

// When each app was in front, oldest first. `rows` have app_id, app_name,
// serial_number, started and ended (seconds since 1970).
function joinSessions(rows) {
  const sessions = [], last = new Map();
  for (const { app_id, app_name, serial_number, started, ended } of [...rows].sort((a, b) => a.started - b.started)) {
    const key = `${serial_number} ${app_id}`;
    const open = last.get(key);
    if (open && started - open.ended <= JOIN_S) { open.ended = Math.max(open.ended, ended); continue; }
    const session = { app_id, app_name, serial_number, started, ended };
    last.set(key, session);
    sessions.push(session);
  }
  return sessions;
}

const save = (serial, consoleUser, userId, { batch, entries, sessions, active }, system) => withTransaction(async (client) => {
  const { rows: [mac] } = await client.query(
    'SELECT app_use_batch FROM mac_app_devices WHERE serial_number = $1 FOR UPDATE', [serial]
  );
  if (!mac || mac.app_use_batch === batch) return;
  await client.query(
    `INSERT INTO app_use (day, serial_number, console_user, app_id, app_name, user_id, seconds, background_seconds, device_type)
     SELECT e.day, $1, $2, e.id, e.name, $3::uuid, e.seconds, e.background, $5
     FROM jsonb_to_recordset($4::jsonb) AS e(day date, id text, name text, seconds int, background int)
     ON CONFLICT (day, serial_number, console_user, app_id) DO UPDATE SET
       seconds  = LEAST(${DAY_S}, app_use.seconds + EXCLUDED.seconds),
       background_seconds = LEAST(${DAY_S}, app_use.background_seconds + EXCLUDED.background_seconds),
       app_name = EXCLUDED.app_name, user_id = COALESCE(EXCLUDED.user_id, app_use.user_id)`,
    [serial, consoleUser || '', userId, JSON.stringify(entries), system]
  );
  // The name is already there, unless the totals of this app come in a later batch.
  await client.query(
    `INSERT INTO app_use (day, serial_number, console_user, app_id, app_name, user_id, seconds, in_front, device_type)
     SELECT s.day, $1, $2, s.id, s.id, $3::uuid, 0, range_agg(tstzrange(to_timestamp(s.start), to_timestamp(s.end))), $5
     FROM jsonb_to_recordset($4::jsonb) AS s(day date, id text, start bigint, "end" bigint) GROUP BY s.day, s.id
     ON CONFLICT (day, serial_number, console_user, app_id) DO UPDATE SET in_front = app_use.in_front + EXCLUDED.in_front`,
    [serial, consoleUser || '', userId, JSON.stringify(sessions), system]
  );
  if (userId) await saveScreenTime(client, serial, userId, active, system);
  await client.query('UPDATE mac_app_devices SET app_use_batch = $2 WHERE serial_number = $1', [serial, batch]);
});

// Saves what a Mac or a PC sent, and says what to record from now on. One that
// is told not to record throws away what it still had. A shared PC can send
// what it kept of someone who signed out: `from` is { name, user } then.
// PCs only record people that ClassGuard knows as students.
async function handleCheckIn({ serial, mode, verified, consoleUser, appUse, system = 'mac', from = null }) {
  if (!verified || (mode === 'off' && system === 'mac')) return { record_app_use: false };
  const records = (who) => mode !== 'off' && (who ? who.role === 'student' : system === 'mac');
  const user = await assignedUser(serial);
  const about = from || { name: consoleUser, user };
  const batch = parseBatch(appUse);
  if (batch && records(about.user)) await save(serial, about.name, about.user?.id || null, batch, system);
  const received = batch?.batch || null;
  if (!records(user)) return { record_app_use: false, ...(system !== 'mac' && { app_use_received: received }) };
  return {
    record_app_use:   true,
    // null: all the time.
    app_use_hours:    mode === 'school_hours' ? await schoolHours(user?.id || null) : null,
    app_use_received: received,
    // Seconds without a touch that still count, and the same while a video plays.
    idle_limit:       await getIdleMinutes() * 60,
    watching_limit:   WATCHING_MINUTES * 60,
  };
}

async function setMode(mode, user) {
  await withTransaction(async (client) => {
    const { rowCount } = await client.query(
      'UPDATE mac_app_config SET app_use_mode = $1, updated_at = NOW() WHERE app_use_mode <> $1', [mode]
    );
    if (rowCount) {
      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, 'mac_app_use_mode', 'mac', $2)`,
        [user.userId, JSON.stringify({ mode })]
      );
    }
  });
}

module.exports = { MODES, hashDeviceKey, parseBatch, joinSessions, assignedUser, schoolHours, isSchoolTime, handleCheckIn, setMode };
