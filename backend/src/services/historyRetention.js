// How long browsing history is kept: the pages opened in Chrome
// (browser_history) and the website lookups (dns_logs), with the hourly totals
// made from them. One setting under Settings > Screen Time & Retention.
//
// The monthly filtering reports (services/filteringReports.js) are proof for
// USAC and are kept for 10 years. They are never touched here.
const { query } = require('../db');
const config = require('../config');
const { CHOICES, keeper } = require('./usageRetention');

const TABLES = ['dns_logs', 'browser_history'];
const TOTALS = 'dns_stats_hourly';
const STEP_DAYS = 30;
const { get, set, due } = keeper({
  keepKey: 'history_keep_days', startKey: 'history_cleanup_from', action: 'history_retention', fallback: 90,
});

// On the primary, each night. The database stores a day at a time, and whole days go.
async function prune(now = Date.now()) {
  const days = await due(now);
  if (!days) return null;
  let dropped = 0;
  for (const table of [...TABLES, TOTALS]) {
    try {
      // A month at a time. Deleting locks the list of people for a moment, and
      // years of history in one go would hold that for 10 seconds.
      const oldest = table === TOTALS ? null : await oldestDay(table);
      const age = oldest ? Math.ceil((now - oldest.getTime()) / 86_400_000) : days;
      for (let keep = Math.max(days, age - STEP_DAYS); ; keep = Math.max(days, keep - STEP_DAYS)) {
        dropped += (await query('SELECT drop_chunks($1::regclass, older_than => make_interval(days => $2))', [table, keep])).rowCount;
        if (keep === days) break;
      }
    } catch (err) {
      console.error(`[retention] couldn't delete old rows of ${table}:`, err.message);
    }
  }
  if (dropped) console.log(`[retention] deleted browsing history older than ${days} days`);
  return dropped;
}

// The first day still kept. Asks for the list of days and not for the rows,
// which takes seconds with years of history.
async function oldestDay(table = 'dns_logs') {
  const { rows } = await query('SELECT MIN(range_start) AS day FROM timescaledb_information.chunks WHERE hypertable_name = $1', [table]);
  return rows[0].day;
}

// Whether old history is still there days after it should have gone.
async function overdue(now = Date.now()) {
  const { keep_days: days, cleanup_from: from } = await get();
  if (!days || !from || now < Date.parse(from) + 2 * 86_400_000) return false;
  const oldest = await Promise.all(TABLES.map(oldestDay));
  return oldest.some(day => day && now - day.getTime() > (days + 3) * 86_400_000);
}

// --- Disk space -------------------------------------------------------------

const BUSY_DAYS  = 10;  // a full school day is the average of the busiest ones
const LOOK_BACK  = 90;
const ENOUGH     = 5;   // days of use before an estimate says anything
const RESTORE_POINTS = 3; // automatic ones, each with a copy of the history
const FREE_SHARE = 0.1; // of the disk, for everything else on the server

// School days in a number of days: 5 in 7, and no more than 180 a year.
const schoolDays = (days) => Math.min(Math.ceil(days * 5 / 7), Math.round(180 * Math.max(1, days / 365)));

const CACHE_MS = 10 * 60_000;
let cached = null;

async function measure() {
  const [sizes, perDay, people, servers] = await Promise.all([
    Promise.all(TABLES.map(t => query('SELECT hypertable_size($1::regclass) AS bytes', [t]))),
    // Only days the database has packed already, because the last two are much bigger.
    query(
      `SELECT SUM(bytes)::bigint AS bytes FROM (
         SELECT c.range_start, s.total_bytes AS bytes FROM timescaledb_information.chunks c
           JOIN chunks_detailed_size('dns_logs') s USING (chunk_schema, chunk_name)
          WHERE c.hypertable_name = 'dns_logs' AND c.is_compressed AND c.range_start > NOW() - make_interval(days => $1)
         UNION ALL
         SELECT c.range_start, s.total_bytes FROM timescaledb_information.chunks c
           JOIN chunks_detailed_size('browser_history') s USING (chunk_schema, chunk_name)
          WHERE c.hypertable_name = 'browser_history' AND c.is_compressed AND c.range_start > NOW() - make_interval(days => $1)
       ) x GROUP BY range_start ORDER BY 1 DESC LIMIT $2`, [LOOK_BACK, BUSY_DAYS]),
    query(
      `SELECT (SELECT COUNT(*) FROM users WHERE role = 'student' AND is_active)::int AS students,
              (SELECT COUNT(DISTINCT s.user_id) FROM ${TOTALS} s JOIN users u ON u.id = s.user_id
                WHERE u.role = 'student' AND s.bucket > NOW() - make_interval(days => $1))::int AS seen`, [LOOK_BACK]),
    query(
      `SELECT DISTINCT ON (h.node_id) h.node_id, COALESCE(n.hostname, h.node_id) AS name,
              (h.metrics->>'os_disk_total_gb')::float AS total_gb, (h.metrics->>'os_disk_used_pct')::float AS used_pct
         FROM node_metrics_history h LEFT JOIN nodes n ON n.node_id = h.node_id
        WHERE h.sampled_at > NOW() - INTERVAL '15 minutes' AND COALESCE(n.is_active, TRUE)
        ORDER BY h.node_id, h.sampled_at DESC`),
  ]);
  const days = perDay.rows.map(r => Number(r.bytes));
  const day  = days.length < ENOUGH ? null : days.reduce((a, b) => a + b, 0) / days.length;
  return {
    now_bytes:     sizes.reduce((sum, r) => sum + Number(r.rows[0].bytes), 0),
    // By number of days; forever is what each year adds.
    estimates:     day == null ? null : Object.fromEntries(CHOICES.map(d => [d, Math.round(day * schoolDays(d || 365))])),
    restore_points: RESTORE_POINTS,
    students:      people.rows[0].students,
    students_seen: people.rows[0].seen,
    servers: servers.rows.filter(s => s.total_gb != null && s.used_pct != null).map(s => ({
      name: s.name,
      // What history may still use, after a tenth of the disk for everything else.
      room_bytes: Math.max(0, Math.round(s.total_gb * (1 - s.used_pct / 100 - FREE_SHARE) * 1024 ** 3)),
    })),
  };
}

async function storage() {
  if (!cached || Date.now() - cached.at > CACHE_MS) {
    // The setting has to work without the numbers.
    const value = await measure().catch(err => { console.error(`[retention] measuring history on ${config.node.id} failed:`, err.message); return null; });
    if (!value) return null;
    cached = { at: Date.now(), value };
  }
  return cached.value;
}

module.exports = { CHOICES, TABLES, get, set, prune, oldestDay, overdue, schoolDays, measure, storage };
