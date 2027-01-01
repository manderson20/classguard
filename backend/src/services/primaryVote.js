// Is the primary really gone? Only a yes lets a standby promote itself.
//
// A standby that lost its own connection sees exactly what it would see if the
// primary were off. So with three or more servers, more than half of the ones that
// aren't the primary have to say that they can't reach it. A server that doesn't
// answer hasn't said so: a standby that is cut off from everyone stays a standby.
//
// With two servers there is nobody to ask, so the standby decides alone. That is
// less safe, and the High Availability page says so.
const axios  = require('axios');
const { pool } = require('../db');
const config = require('../config');

// votes: one for each of the other standbys. true = it reaches the primary,
// false = it doesn't, null = no answer, or it knows no primary.
function isGone(selfReaches, votes) {
  const down = [selfReaches, ...votes].filter(v => v === false).length;
  return !selfReaches && down > (votes.length + 1) / 2;
}

async function primaryIsGone() {
  const { rows: [primary] } = await pool.query(
    `SELECT node_id, api_url FROM nodes WHERE ha_role = 'primary' AND is_active ORDER BY last_seen DESC LIMIT 1`);
  if (!primary?.api_url) return false; // nobody to miss
  const { rows: peers } = await pool.query(
    'SELECT api_url FROM nodes WHERE node_id <> $1 AND node_id <> $2 AND is_active', [config.node.id, primary.node_id]);

  const [self, ...votes] = await Promise.all([
    axios.get(`${primary.api_url}/health`, { timeout: 3000 }).then(() => true, () => false),
    ...peers.map(p => axios.get(`${p.api_url}/api/v1/ha/can-reach-primary`, { timeout: 5000 })
      .then(r => (typeof r.data?.reachable === 'boolean' ? r.data.reachable : null), () => null)),
  ]);
  return isGone(self, votes);
}

module.exports = { isGone, primaryIsGone };
