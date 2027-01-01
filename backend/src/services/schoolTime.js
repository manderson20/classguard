// The school's time zone (settings.time_zone, Settings > Time Zone).
//
// Containers run in UTC, so anything a person sets as a time of day ("period 1
// starts at 08:10", "back up at 02:30") has to be compared with the school's
// clock and not the server's. Until someone picks a zone, the server's own is
// used, as before 0.42.
const { query } = require('../db');

const serverZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

// For formatting without a database call. startScheduler() refreshes it every
// minute on every node.
let current = serverZone();

function works(zone) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; } catch { return false; }
}

async function getTimeZone() {
  const { rows } = await query(`SELECT value FROM settings WHERE key = 'time_zone'`);
  const chosen = rows[0]?.value;
  current = chosen && works(chosen) ? chosen : serverZone();
  return current;
}

// Node and PostgreSQL both have to know the name: SQL compares times too.
async function isTimeZone(zone) {
  if (typeof zone !== 'string' || !works(zone)) return false;
  const { rows } = await query('SELECT 1 FROM pg_timezone_names WHERE name = $1', [zone]);
  return rows.length > 0;
}

// { date: '2026-12-29', time: '08:10', day: 2 } on the school's clock (0 = Sunday)
function clock(at = new Date(), zone = current) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(at).map(x => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, time: `${p.hour}:${p.minute}`, day: new Date(`${date}T00:00:00Z`).getUTCDay() };
}

// Did the school's clock reach `time` ('HH:MM') between these two moments?
// Compares a range because clocks skip an hour in spring: 02:30 doesn't exist
// that day, and is reached when 01:59 becomes 03:00.
function reached(time, before, now, zone = current) {
  const a = clock(before, zone);
  const b = clock(now, zone);
  return b.time >= time && (a.date < b.date || a.time < time);
}

// A 'YYYY-MM-DD' from a date picker means that whole day at school. Returns the
// moment it starts, or with { end: true } the moment it's over. Anything else
// is taken as an exact time.
async function dayEdge(value, { end = false } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(value);
  const { rows: [row] } = await query(
    `SELECT ($1::date + $2::int)::timestamp AT TIME ZONE $3 AS at`,
    [value, end ? 1 : 0, await getTimeZone()]
  );
  return row.at;
}

const formatDate     = (at, options) => new Date(at).toLocaleDateString('en-US', { ...options, timeZone: current });
const formatTime     = (at) => new Date(at).toLocaleTimeString('en-US', { timeZone: current });
const formatDateTime = (at) => new Date(at).toLocaleString('en-US', { timeZone: current });

module.exports = {
  getTimeZone, isTimeZone, serverZone, clock, reached, dayEdge, formatDate, formatTime, formatDateTime,
};
