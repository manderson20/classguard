// How long screen time and app use are kept: one setting for both, under
// Settings > Screen Time & Retention.
const { query, withTransaction } = require('../db');
const { END } = require('./screenTime');

const KEEP_KEY  = 'usage_keep_days';
const START_KEY = 'usage_cleanup_from';
const DEFAULT   = 365;
// 0 is forever.
const CHOICES   = [90, 180, 365, 730, 1095, 0];

// A time to keep something, in the setting `keepKey`. Nothing is deleted before
// the date in `startKey`, which a migration sets to 7 days after the update, so
// that a school can choose before its older history goes.
function keeper({ keepKey, startKey, action, fallback = DEFAULT }) {
  // { keep_days, cleanup_from }
  async function get() {
    const { rows } = await query('SELECT key, value FROM settings WHERE key = ANY($1)', [[keepKey, startKey]]);
    const saved = Object.fromEntries(rows.map(r => [r.key, r.value]));
    const from  = new Date(saved[startKey] ?? NaN);
    return {
      keep_days:    saved[keepKey] == null ? fallback : Number(saved[keepKey]),
      cleanup_from: Number.isNaN(from.getTime()) ? null : from.toISOString(),
    };
  }

  async function set(days, user) {
    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [keepKey, String(days)]
      );
      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, $2, 'settings', $3)`,
        [user.userId, action, JSON.stringify({ keep_days: days })]
      );
    });
  }

  // How many days old something must be to go now, or null for nothing. When in
  // doubt, nothing.
  async function due(now = Date.now()) {
    const { keep_days: days, cleanup_from: from } = await get();
    if (!from) {
      // Lost when an older backup was restored. Wait again.
      await query(`INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [startKey, new Date(now + 7 * 86_400_000).toISOString()]);
      return null;
    }
    return !days || !CHOICES.includes(days) || now < Date.parse(from) ? null : days;
  }

  return { get, set, due };
}

const usage = keeper({ keepKey: KEEP_KEY, startKey: START_KEY, action: 'usage_retention' });

async function prune(now = Date.now()) {
  const days = await usage.due(now);
  if (!days) return;
  await query(`DELETE FROM screen_time_intervals s WHERE ${END} < NOW() - make_interval(days => $1)`, [days]);
  await query('DELETE FROM app_use WHERE day < CURRENT_DATE - $1::int', [days]);
}

module.exports = { KEEP_KEY, START_KEY, CHOICES, keeper, get: usage.get, set: usage.set, prune };
