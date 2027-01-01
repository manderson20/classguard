// Notices when this server comes back after another one took over as primary.
//
// It was the primary, went away, a standby was promoted, and now it is back. Its
// database never heard of that: both servers are primaries with their own copy.
// Until this server is added to the cluster again it must not hand out addresses
// that the new primary hands out too, and must not take the shared address.
//
// Only the other servers can tell, so they are asked. Each answers with its
// database's identity and timeline. Copies of one database share the identity,
// and Postgres raises the timeline with every promotion, so of two primaries with
// the same identity the one with the higher timeline took over last. Two separate
// installs never count as one another's replacement.
//
// A server that can't be reached says nothing: a primary whose standbys are all
// off has to keep working.
const axios  = require('axios');
const crypto = require('crypto');
const { pool } = require('../db');
const config = require('../config');

const EVERY_MS = 10_000;

// 'unknown' until the others were asked once, then 'current' or 'replaced'.
// 'replaced' stays until this server restarts, so that it doesn't start again
// each time the new primary can't be reached for a moment.
let state = 'unknown';
let replacedBy = null; // { node_id, api_url }
let replaces   = [];   // old primaries that are on, and that this server took over from
let conflict   = false; // another server is a primary too

const clusterOf = (systemId) => crypto.createHash('sha256').update(`classguard:${systemId}`).digest('hex').slice(0, 32);

// { cluster, timeline }, or null on a standby and when the database doesn't answer.
async function identity() {
  try {
    const { rows: [row] } = await pool.query(
      `SELECT (SELECT system_identifier::text FROM pg_control_system()) AS id,
              ('x' || substr(pg_walfile_name(pg_current_wal_lsn()), 1, 8))::bit(32)::int AS timeline
       WHERE NOT pg_is_in_recovery()`
    );
    if (!row) return null;
    return { cluster: clusterOf(row.id), timeline: row.timeline };
  } catch {
    return null;
  }
}

// own: identity() of this server. answers: what the others' role-check said.
function compare(own, answers) {
  const writable = answers.filter(a => a && a.node_id !== config.node.id && a.in_recovery === false);
  const related  = own ? writable.filter(a => a.cluster === own.cluster && Number.isInteger(a.timeline)) : [];
  const newer    = related.filter(a => a.timeline > own.timeline).sort((a, b) => b.timeline - a.timeline);
  return {
    conflict:   newer.length > 0 || writable.some(a => a.role === 'primary'),
    replacedBy: newer[0] || null,
    replaces:   related.filter(a => a.timeline < own.timeline && a.role === 'primary'),
  };
}

async function check() {
  if (config.node.role !== 'primary') return;
  const { rows: peers } = await pool.query(
    'SELECT node_id, api_url FROM nodes WHERE node_id <> $1 AND api_url IS NOT NULL', [config.node.id]);
  const own = await identity();
  const answers = await Promise.all(peers.map(({ api_url }) =>
    axios.get(`${api_url}/api/v1/ha/role-check`, { timeout: 3000 }).then(({ data }) => ({ ...data, api_url }), () => null)));

  const found = compare(own, answers);
  const pick = ({ node_id, api_url }) => ({ node_id, api_url });
  replaces = found.replaces.map(pick);
  if (found.replacedBy) {
    if (state !== 'replaced') {
      console.error(`[ha] ${found.replacedBy.node_id} took over as primary while this server was away. DHCP and the shared address are off here until it is added to the cluster again.`);
    }
    state = 'replaced';
    replacedBy = pick(found.replacedBy);
  } else if (state === 'unknown') {
    state = 'current';
  }

  conflict = found.conflict || state === 'replaced';
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('split_brain_detected', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value WHERE settings.value IS DISTINCT FROM EXCLUDED.value`,
    [String(conflict)]);
}

function start() {
  const run = async () => {
    await check().catch(err => console.warn('[ha] asking the other servers failed:', err.message));
    setTimeout(run, EVERY_MS);
  };
  run();
}

// Only a primary can be replaced.
const getState = () => (config.node.role === 'primary' ? state : 'current');

// For a DHCP sync. → true when this server may send Kea its subnets. A server
// that was replaced takes away the ones Kea still has.
async function mayServeDhcp(clearSubnets) {
  const now = getState();
  if (now === 'replaced') await clearSubnets();
  return now === 'current';
}

function whyNot() {
  return getState() === 'replaced'
    ? `${replacedBy.node_id} is the primary server now, so DHCP is off on this one. Make the change there.`
    : 'This server is still asking the other servers which one is the primary. Try again in a few seconds.';
}

module.exports = {
  start, check, identity, clusterOf, compare, getState, mayServeDhcp, whyNot,
  getReplacedBy: () => replacedBy,
  getReplaces: () => replaces,
  hasConflict: () => conflict,
};
