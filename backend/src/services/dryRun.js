// Dry Run Mode outside the DNS engine: what each student's Chrome is told
// while it's on, and keeping every server of a cluster in step.
const { query } = require('../db');
const redis = require('../redis');

const KEY = 'classguard:dry-run';

// The policy as Chrome should apply it right now. While dry run is on, its
// block rules are taken out. Lessons, Penalty Box and test locks stay, since a
// person started those on purpose. Not cached, so it ends as soon as dry run does.
async function forChrome(policy) {
  if (!policy || !await redis.get(KEY).catch(() => null)) return policy;
  return {
    ...policy,
    dryRun: true,
    resolvedDenyDomains: [],
    resolvedUrlRules: (policy.resolvedUrlRules || []).filter(r => r.rule_type !== 'deny'),
    block_direct_ip: false,
  };
}

// Each server's DNS engine reads its own Redis, but dry run is switched on
// through one of them. The setting is in the shared database, so every server
// copies it from there. If the database can't be reached, nothing changes and
// the key still expires by itself.
async function syncState() {
  const { rows: [row] } = await query(`SELECT value FROM settings WHERE key = 'dry_run_state'`);
  let state = null;
  try { state = JSON.parse(row?.value ?? 'null'); } catch { /* unreadable means off */ }
  const left = state?.active ? Math.floor((state.expiresAt - Date.now()) / 1000) : 0;
  if (left > 0) await redis.set(KEY, JSON.stringify(state), 'EX', left);
  else await redis.del(KEY);
}

module.exports = { forChrome, syncState };
