const { pool } = require('../db');
const { callServer } = require('./clusterLink');

// The primary, from this node's own (replicated) data, for relaying a request to
// it: request({ method, path, data, timeout }). Null while it isn't replicated yet.
async function findPrimary() {
  const { rows: [primary] } = await pool.query(
    `SELECT node_id, hostname, api_url FROM nodes WHERE ha_role = 'primary' AND is_active ORDER BY last_seen DESC LIMIT 1`
  );
  if (!primary?.api_url) return null;
  return { nodeId: primary.node_id, request: (options) => callServer(primary, options) };
}

module.exports = { findPrimary };
