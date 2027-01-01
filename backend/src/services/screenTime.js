// Screen time: when each student had a device in use, on any device.
//
// Every device saves stretches of time (start, end). A student's total is the
// time covered by at least one of them, so a Mac that runs both the ClassGuard
// app and Chrome, or two devices used at once, counts once.
const { query } = require('../db');
const { personIn } = require('./places');

const MAX_ENTRIES  = 200;
const MAX_AGE_DAYS = 31;
const DAY_MS       = 86_400_000;
const CLOCK_SLACK  = 2 * 60_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Chrome's name for the system it runs on.
const DEVICE_TYPES = { cros: 'chromebook', mac: 'mac', win: 'windows', linux: 'linux' };

// A stretch from before 0.0.35 of the extension has no end while it's going on,
// and keeps none if the device was put away. It was in use until the last time
// it was heard from, not until now.
const END = 'COALESCE(s.ended_at, s.last_heartbeat_at)';

// { now, os, stretches: [{ id, start, end }] } as sent by a device, with its
// clock corrected. Anything not believable is dropped by itself.
function parseStretches(value, serverNow = Date.now()) {
  if (!Array.isArray(value?.stretches)) return [];
  const ahead = Number.isFinite(value.now) ? value.now - serverNow : 0;
  const shift = Math.abs(ahead) > CLOCK_SLACK ? ahead : 0;
  const found = new Map();
  for (const x of value.stretches.slice(0, MAX_ENTRIES)) {
    if (!UUID.test(x?.id) || !Number.isFinite(x.start) || !Number.isFinite(x.end)) continue;
    const start = x.start - shift;
    const end   = Math.min(x.end - shift, serverNow);
    if (start > end || end - start > DAY_MS || start < serverNow - MAX_AGE_DAYS * DAY_MS) continue;
    found.set(x.id.toLowerCase(), { id: x.id.toLowerCase(), start: new Date(start), end: new Date(end) });
  }
  return [...found.values()];
}

// The same stretch can come again, longer than before.
async function saveStretches(studentId, { deviceId = null, deviceType, source }, stretches) {
  if (!stretches.length) return;
  await query(
    `INSERT INTO screen_time_intervals AS s (id, student_id, device_id, device_type, source, started_at, ended_at, last_heartbeat_at)
     SELECT x.id, $1, $2, $3, $4, x.start, x."end", x."end"
     FROM jsonb_to_recordset($5::jsonb) AS x(id uuid, start timestamptz, "end" timestamptz)
     ON CONFLICT (id) DO UPDATE SET
       ended_at          = GREATEST(s.ended_at, EXCLUDED.ended_at),
       last_heartbeat_at = GREATEST(s.last_heartbeat_at, EXCLUDED.last_heartbeat_at)
     WHERE s.student_id = EXCLUDED.student_id`,
    [studentId, deviceId, deviceType, source, JSON.stringify(stretches)]
  );
}

// What Chrome sent with a heartbeat. Says whether to go on recording: only
// students are.
async function recordFromChrome(user, deviceId, value) {
  if (user.role !== 'student') return false;
  await saveStretches(user.userId,
    { deviceId, deviceType: DEVICE_TYPES[value?.os] || 'other', source: 'chrome' }, parseStretches(value));
  return true;
}

// Seconds in use per student, and per type of device. The types can add up to
// more than the total, when two were used at once.
// teacherId: only the students of their classes, and those in `places`.
async function totals({ from, to, teacherId = null, places = null, limit, offset }) {
  const values = [from, to, teacherId, limit, offset];
  const covered = personIn(places, 's.student_id', values);
  const { rows } = await query(
    `WITH used AS (
       SELECT s.student_id, COALESCE(s.device_type, 'other') AS device_type,
         tstzrange(GREATEST(s.started_at, $1), LEAST(${END}, $2)) AS span
       FROM screen_time_intervals s
       WHERE s.started_at < $2 AND ${END} > $1 AND ${END} > s.started_at
         AND ($3::uuid IS NULL OR ${covered} OR s.student_id IN (
           SELECT cm.student_id FROM class_members cm JOIN classes c ON c.id = cm.class_id WHERE c.id IN (SELECT class_id FROM class_staff WHERE user_id = $3)))
     ),
     total AS (
       SELECT student_id, SUM(EXTRACT(EPOCH FROM upper(span) - lower(span))) AS seconds
       FROM (SELECT student_id, unnest(range_agg(span)) AS span FROM used GROUP BY student_id) x GROUP BY student_id
     ),
     by_type AS (
       SELECT student_id, jsonb_object_agg(device_type, seconds) AS types FROM (
         SELECT student_id, device_type, SUM(EXTRACT(EPOCH FROM upper(span) - lower(span)))::int AS seconds
         FROM (SELECT student_id, device_type, unnest(range_agg(span)) AS span FROM used GROUP BY 1, 2) x GROUP BY 1, 2
       ) y GROUP BY student_id
     )
     SELECT u.id, u.full_name, u.email, u.google_ou, t.seconds::int AS active_seconds, b.types AS device_types
     FROM total t JOIN by_type b USING (student_id) JOIN users u ON u.id = t.student_id
     WHERE u.role = 'student' AND u.is_active
     ORDER BY t.seconds DESC, u.id LIMIT $4 OFFSET $5`,
    values
  );
  return rows;
}

// One student's seconds for each day on the school's clock. A stretch over
// midnight is split between the two days.
async function byDay(studentId, from, to, zone) {
  const { rows } = await query(
    `WITH used AS (
       SELECT COALESCE(s.device_type, 'other') AS device_type, tstzrange(GREATEST(s.started_at, $2), LEAST(${END}, $3)) AS span
       FROM screen_time_intervals s
       WHERE s.student_id = $1 AND s.started_at < $3 AND ${END} > $2 AND ${END} > s.started_at
     ),
     -- NULL is every type together.
     covered AS (
       SELECT device_type, unnest(range_agg(span)) AS span FROM used GROUP BY GROUPING SETS ((device_type), ())
     ),
     split AS (
       SELECT d::date AS day, device_type,
         span * tstzrange(d::timestamp AT TIME ZONE $4, (d + INTERVAL '1 day')::timestamp AT TIME ZONE $4) AS span
       FROM covered, generate_series((lower(span) AT TIME ZONE $4)::date::timestamp, (upper(span) AT TIME ZONE $4)::date::timestamp, '1 day') AS d
     ),
     sums AS (
       SELECT day, device_type, SUM(EXTRACT(EPOCH FROM upper(span) - lower(span)))::int AS seconds
       FROM split WHERE NOT isempty(span) GROUP BY day, device_type
     )
     SELECT day::text, MAX(seconds) FILTER (WHERE device_type IS NULL) AS active_seconds,
       jsonb_object_agg(device_type, seconds) FILTER (WHERE device_type IS NOT NULL) AS device_types
     FROM sums GROUP BY day ORDER BY day`,
    [studentId, from, to, zone]
  );
  return rows;
}

module.exports = { END, parseStretches, saveStretches, recordFromChrome, totals, byDay };
