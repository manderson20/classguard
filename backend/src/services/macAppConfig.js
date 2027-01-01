// The Mac app's settings, which the Windows and Linux app shares in part. Apart
// from macApp.js, because the Mac app's build on GitHub loads that one without
// any packages installed.
const { query } = require('../db');
const { normalizeServerUrl } = require('./macApp');

// The server address and school name are already known to ClassGuard, so an
// admin only sets them here to use something different.
async function getConfig() {
  const { rows: [row] } = await query(
    `SELECT c.*,
       (SELECT value FROM settings WHERE key = 'blockpage_school_name') AS school_name,
       (SELECT domain FROM tls_config WHERE enabled AND domain IS NOT NULL LIMIT 1) AS tls_domain
     FROM mac_app_config c`
  );
  const { school_name, tls_domain, ...config } = row;
  return {
    ...config,
    server_url:        config.server_url || (tls_domain ? normalizeServerUrl(`https://${tls_domain}`) : null),
    organization_name: config.organization_name || school_name || 'Your school',
    overrides:         { server_url: config.server_url, organization_name: config.organization_name },
  };
}

module.exports = { getConfig };
