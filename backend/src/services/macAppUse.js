// Which apps are used on Macs, and for how long. The ClassGuard app counts the
// app in front while someone is using the Mac, and sends totals per day.
//   - Each school picks when: all the time, school hours or off.
//   - Only counted from a Mac that proves who it is with its own key.
//   - Staff Macs aren't recorded.
const crypto = require('crypto');
const { query, withTransaction } = require('../db');

const MODES         = ['always', 'school_hours', 'off'];
const KEEP_DAYS     = 365;
const MAX_ENTRIES   = 200;
const MAX_AGE_DAYS  = 31;
const DAY_S         = 86_400;

// The key a Mac made for itself: 64 hex characters. Only its hash is kept.
const hashDeviceKey = (key) =>
  (typeof key === 'string' && /^[0-9a-f]{64}$/.test(key) ? crypto.createHash('sha256').update(key).digest('hex') : null);

const clean = (v, max) => (typeof v === 'string' ? v.replace(/\p{Cc}/gu, '').trim().slice(0, max) : '');

// { batch, entries } as sent by a Mac, or null. One bad entry is dropped by
// itself: refusing the batch would make the Mac send it forever.
function parseBatch(value, now = Date.now()) {
  const batch = clean(value?.batch, 64);
  if (!batch || !Array.isArray(value.entries)) return null;
  const totals = new Map();
  for (const e of value.entries.slice(0, MAX_ENTRIES)) {
    const id = clean(e?.id, 200);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(e?.day) ? Date.parse(`${e.day}T00:00:00Z`) : NaN;
    // A day's leeway each way, because the Mac's day isn't the server's.
    if (!id || !(day < now + DAY_S * 1000) || day < now - (MAX_AGE_DAYS + 1) * DAY_S * 1000) continue;
    if (new Date(day).toISOString().slice(0, 10) !== e.day) continue;
    if (!Number.isInteger(e.seconds) || e.seconds <= 0 || e.seconds > DAY_S) continue;
    const key = `${e.day} ${id}`;
    const seconds = Math.min(DAY_S, (totals.get(key)?.seconds || 0) + e.seconds);
    totals.set(key, { day: e.day, id, name: clean(e.name, 100) || id, seconds });
  }
  return { batch, entries: [...totals.values()] };
}

// Who a Mac is assigned to. Like neverLocked.js, a student wins when the MDM
// and the inventory disagree.
async function assignedUser(serial) {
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

const save = (serial, consoleUser, userId, { batch, entries }) => withTransaction(async (client) => {
  const { rows: [mac] } = await client.query(
    'SELECT app_use_batch FROM mac_app_devices WHERE serial_number = $1 FOR UPDATE', [serial]
  );
  if (!mac || mac.app_use_batch === batch) return;
  await client.query(
    `INSERT INTO mac_app_use (day, serial_number, console_user, app_id, app_name, user_id, seconds)
     SELECT e.day, $1, $2, e.id, e.name, $3::uuid, e.seconds
     FROM jsonb_to_recordset($4::jsonb) AS e(day date, id text, name text, seconds int)
     ON CONFLICT (day, serial_number, console_user, app_id) DO UPDATE SET
       seconds  = LEAST(${DAY_S}, mac_app_use.seconds + EXCLUDED.seconds),
       app_name = EXCLUDED.app_name, user_id = COALESCE(EXCLUDED.user_id, mac_app_use.user_id)`,
    [serial, consoleUser || '', userId, JSON.stringify(entries)]
  );
  await client.query('UPDATE mac_app_devices SET app_use_batch = $2 WHERE serial_number = $1', [serial, batch]);
});

// Saves what a Mac sent, and says what to record from now on. A Mac that is
// told not to record throws away what it still had.
async function handleCheckIn({ serial, mode, verified, consoleUser, appUse }) {
  if (mode === 'off' || !verified) return { record_app_use: false };
  const user = await assignedUser(serial);
  if (user && user.role !== 'student') return { record_app_use: false };
  const batch = parseBatch(appUse);
  if (batch) await save(serial, consoleUser, user?.id || null, batch);
  return {
    record_app_use:   true,
    // null: all the time.
    app_use_hours:    mode === 'school_hours' ? await schoolHours(user?.id || null) : null,
    app_use_received: batch?.batch || null,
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

const prune = () => query('DELETE FROM mac_app_use WHERE day < CURRENT_DATE - $1::int', [KEEP_DAYS]);

module.exports = { MODES, KEEP_DAYS, hashDeviceKey, parseBatch, assignedUser, schoolHours, handleCheckIn, setMode, prune };
