const { pool } = require('../db');

// The primary's api_url and internal_secret, from this node's own (replicated)
// data, for relaying a request to it. Null if either isn't replicated yet
// (primary not joined, or too new).
async function findPrimary() {
  const { rows: [primary] } = await pool.query(
    `SELECT api_url FROM nodes WHERE ha_role = 'primary' AND is_active ORDER BY last_seen DESC LIMIT 1`
  );
  const { rows: [secretRow] } = await pool.query(`SELECT value FROM settings WHERE key = 'internal_secret'`);
  if (!primary?.api_url || !secretRow?.value) return null;
  return { apiUrl: primary.api_url, secret: secretRow.value };
}

module.exports = { findPrimary };
