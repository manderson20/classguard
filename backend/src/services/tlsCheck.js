// Checking who is on the other end of an https address ClassGuard signs in to.
//
// Student information systems have a real certificate, so OneRoster always checks
// it unless someone turns that off. Network controllers often come with one they
// made themselves. So for those, extra_config.verify_ssl is true (always), false
// (never), or missing: then it turns to true by itself as soon as the controller
// is seen with a certificate that holds, and stays that way.
const net = require('net');
const tls = require('tls');
const { query } = require('../db');

const PROBLEM = /CERT|certificate|SELF_SIGNED|UNABLE_TO_(GET_ISSUER|VERIFY_LEAF)/i;
const isAboutCertificate = (err) => PROBLEM.test(`${err.code || ''} ${err.message}`);

// Does this address have a certificate that holds? null when it didn't answer.
function certificateHolds(address, timeout = 5000) {
  return new Promise((resolve) => {
    let url;
    try { url = new URL(address); } catch { return resolve(null); }
    if (url.protocol !== 'https:') return resolve(null);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const socket = tls.connect({ host, port: Number(url.port) || 443, ...(!net.isIP(host) && { servername: host }) },
      () => { resolve(true); socket.destroy(); });
    socket.setTimeout(timeout, () => { resolve(null); socket.destroy(); });
    socket.on('error', (err) => resolve(isAboutCertificate(err) ? false : null));
  });
}

// The controller to use for a sync or a test, with the check turned on for good
// when its certificate holds.
async function settle(controller) {
  const extra = controller.extra_config || {};
  if (typeof extra.verify_ssl === 'boolean' || !(await certificateHolds(controller.base_url))) return controller;
  await query(`UPDATE network_controllers SET extra_config = COALESCE(extra_config, '{}') || '{"verify_ssl": true}' WHERE id = $1`, [controller.id])
    .catch(err => console.warn('[network] certificate check not saved:', err.message));
  return { ...controller, extra_config: { ...extra, verify_ssl: true } };
}

// Says what to do about a certificate that was refused. Other errors stay as they are.
function explain(err, how) {
  if (isAboutCertificate(err)) {
    err.message = `The certificate of this address can't be trusted (${err.code || err.message}), so ClassGuard sent no password. Renew the certificate, or ${how}.`;
  }
  return err;
}

module.exports = { certificateHolds, settle, explain };
