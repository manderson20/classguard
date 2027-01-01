// The address of this ClassGuard, for links in emails.
const { query } = require('../db');
const config = require('../config');

async function siteAddress() {
  const { rows } = await query('SELECT domain FROM tls_config WHERE enabled = true AND domain IS NOT NULL LIMIT 1');
  return (rows[0] ? `https://${rows[0].domain}` : config.appUrl).replace(/\/$/, '');
}

module.exports = { siteAddress };
