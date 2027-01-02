const { query } = require('../db');

// The address that students' devices know this server by: the one set by hand for
// the Chrome extension, else the domain of the certificate, else APP_URL. The
// extension is built with it. source says which one it was.
async function publicUrl() {
  const { rows: [set] } = await query("SELECT value FROM settings WHERE key = 'extension_public_url'");
  if (set?.value) return { url: set.value, source: 'override' };
  const { rows: [tls] } = await query('SELECT domain FROM tls_config WHERE enabled = true AND domain IS NOT NULL LIMIT 1');
  if (tls?.domain) return { url: `https://${tls.domain}`, source: 'tls_config' };
  return { url: process.env.APP_URL || '', source: 'app_url_fallback' };
}

module.exports = { publicUrl };
