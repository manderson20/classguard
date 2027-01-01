// Which versions the servers are offered under System Updates. A channel is a
// branch on GitHub. The choice is for the whole cluster: the servers share one
// database, so they have to run the same version. The host reads the setting in
// infrastructure/update-watcher/download.sh, which has these names too.
const { pool } = require('../db');
const restorePoints = require('./restorePoints');

const BRANCHES = { stable: 'main', development: 'dev' };
const DEFAULT = 'stable';

class Refused extends Error {}

const isChannel = (channel) => Object.hasOwn(BRANCHES, channel);

async function current() {
  const { rows: [row] } = await pool.query(`SELECT value FROM settings WHERE key = 'update_channel'`);
  return isChannel(row?.value) ? row.value : DEFAULT;
}

// Runs on the primary. Not while an update is waiting or running: the servers
// could end up on different versions.
async function change(channel, userId) {
  if (await restorePoints.isRestoring()) {
    throw new Refused('ClassGuard is being restored to an earlier version. Try again when that has finished.');
  }
  const { rowCount } = await pool.query(`SELECT 1 FROM update_schedule WHERE status IN ('pending', 'in_progress')`);
  if (rowCount) throw new Refused('An update is scheduled or running. Cancel it or wait until it has finished.');
  await pool.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ('update_channel', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [channel]
  );
  await pool.query(
    `INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, 'update_channel', 'settings', $2)`,
    [userId || null, JSON.stringify({ channel })]
  ).catch(err => console.error('[update-channel] audit:', err.message));
}

// Is version a higher than b? They look like 1.2.3, or 1.3.0-dev.4 for a
// development version, which comes before 1.3.0.
function isNewer(a, b) {
  const [x, y] = [a, b].map(v => {
    const [numbers, dev] = v.split('-');
    return [...numbers.split('.'), dev ? dev.split('.').pop() : Infinity].map(Number);
  });
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

module.exports = { BRANCHES, Refused, isChannel, current, change, isNewer };
