// How long screen time and app use are kept: one setting for both, under
// Settings > Screen Time & Retention.
const { query, withTransaction } = require('../db');
const { END } = require('./screenTime');

const KEEP_KEY  = 'usage_keep_days';
const START_KEY = 'usage_cleanup_from';
const DEFAULT   = 365;
// 0 is forever.
const CHOICES   = [90, 180, 365, 730, 1095, 0];

// { keep_days, cleanup_from }. Nothing is deleted before cleanup_from, which
// migration 179 sets to 7 days after the update, so that a school can choose
// before its older history goes.
async function get() {
  const { rows } = await query('SELECT key, value FROM settings WHERE key = ANY($1)', [[KEEP_KEY, START_KEY]]);
  const saved = Object.fromEntries(rows.map(r => [r.key, r.value]));
  const from  = new Date(saved[START_KEY] ?? NaN);
  return {
    keep_days:    saved[KEEP_KEY] == null ? DEFAULT : Number(saved[KEEP_KEY]),
    cleanup_from: Number.isNaN(from.getTime()) ? null : from.toISOString(),
  };
}

async function set(days, user) {
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [KEEP_KEY, String(days)]
    );
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, 'usage_retention', 'settings', $2)`,
      [user.userId, JSON.stringify({ keep_days: days })]
    );
  });
}

// Deletes what is too old. When in doubt, it deletes nothing.
async function prune(now = Date.now()) {
  const { keep_days: days, cleanup_from: from } = await get();
  if (!from) {
    // Lost when an older backup was restored. Wait again.
    await query(`INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [START_KEY, new Date(now + 7 * 86_400_000).toISOString()]);
    return;
  }
  if (!days || !CHOICES.includes(days) || now < Date.parse(from)) return;
  await query(`DELETE FROM screen_time_intervals s WHERE ${END} < NOW() - make_interval(days => $1)`, [days]);
  await query('DELETE FROM app_use WHERE day < CURRENT_DATE - $1::int', [days]);
}

module.exports = { KEEP_KEY, START_KEY, CHOICES, get, set, prune };
