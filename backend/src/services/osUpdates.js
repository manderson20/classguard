// Ubuntu's own security updates on this server, as the update watcher reports them
// (infrastructure/os-updates/report.sh). ClassGuard only shows this, it never
// changes Ubuntu's settings. Kept in this server's own Redis, because a standby
// can't write to the database, and gone when reports stop.
const redis = require('../redis');

const KEY = 'os:updates';
const KEEP_SECONDS = 3 * 3600; // the script reports every hour

const time = (seconds) => (Number.isInteger(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null);

// on: null when this isn't Ubuntu or Debian, so nobody is told it's off.
const clean = (b) => ({
  system:         String(b.system || '').replace(/[^\w .()-]/g, '').slice(0, 60) || null,
  on:             typeof b.on === 'boolean' ? b.on : null,
  restarts:       b.restarts === true, // whether Ubuntu restarts the server by itself
  last_run:       time(b.last_run),
  waiting:        Number.isInteger(b.waiting) && b.waiting >= 0 ? b.waiting : null,
  restart_since:  time(b.restart_since),
  checked_at:     new Date().toISOString(),
});

const save = (report) => redis.set(KEY, JSON.stringify(clean(report)), 'EX', KEEP_SECONDS);

async function get() {
  try { return JSON.parse(await redis.get(KEY)); } catch { return null; }
}

module.exports = { clean, save, get };
