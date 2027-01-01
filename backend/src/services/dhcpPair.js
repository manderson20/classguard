// Two DHCP servers that act as one. The primary gives out the addresses; one
// standby keeps a copy of every lease and takes over when the primary stops
// answering. Kea does this itself with its High Availability hook ("hot
// standby"); this file decides who the two are and gives them their settings.
//
// The servers talk over HTTPS on port 8001 and only accept each other: both use
// the same certificate, made here once and kept encrypted in the database that
// the servers share. Kea needs it in files, in a volume only it and the API have.
const fs     = require('fs');
const net    = require('net');
const path   = require('path');
const crypto = require('crypto');
const https  = require('https');
const axios  = require('axios');
const forge  = require('node-forge');
const { pool } = require('../db');
const config   = require('../config');
const { seal, open } = require('./secretBox');
const replaced = require('./replaced');

const PORT = 8001;
const HOOK = '/usr/lib/x86_64-linux-gnu/kea/hooks/libdhcp_ha.so';
const KEA_CERT_DIR = '/etc/kea/certs'; // the same volume, as Kea sees it
const SEALED_KEY   = 'dhcp_pair_sealed'; // not one of the settings the API returns

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };

// { primary, standby } rows of nodes, or null when there is nobody to pair with.
async function members() {
  if (replaced.getState() === 'replaced') return null; // its own database still says it is the primary
  const { rows } = await pool.query(
    `SELECT node_id, hostname, api_url, ha_role FROM nodes
     WHERE is_active AND node_id IS NOT NULL AND api_url IS NOT NULL
     ORDER BY failover_priority DESC, node_id`
  );
  const usable  = rows.map(r => ({ ...r, address: hostOf(r.api_url) }))
    .filter(r => net.isIPv4(r.address) && !r.address.startsWith('127.'));
  const primary = usable.find(r => r.ha_role === 'primary');
  const standby = usable.find(r => r.ha_role === 'standby');
  return primary && standby ? { primary, standby } : null;
}

function makeCertificate() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding:  { type: 'spki',  format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const cert = forge.pki.createCertificate();
  cert.publicKey    = forge.pki.publicKeyFromPem(publicKey);
  cert.serialNumber = `01${crypto.randomBytes(15).toString('hex')}`;
  cert.validity.notBefore = new Date(Date.now() - 86400_000);
  // Only these two servers ever see it, so there is nothing to renew it for.
  cert.validity.notAfter  = new Date(Date.now() + 30 * 365 * 86400_000);
  const name = [{ name: 'commonName', value: 'ClassGuard DHCP servers' }];
  cert.setSubject(name);
  cert.setIssuer(name);
  cert.setExtensions([{ name: 'basicConstraints', cA: true }]);
  cert.sign(forge.pki.privateKeyFromPem(privateKey), forge.md.sha256.create());
  return { cert: forge.pki.certificateToPem(cert).replace(/\r/g, ''), key: privateKey };
}

// The shared certificate. Only the primary can make one; a standby gets null
// until it has arrived in its copy of the database.
async function certificate() {
  const read = async () => {
    const { rows: [row] } = await pool.query('SELECT value FROM settings WHERE key = $1', [SEALED_KEY]);
    return row && JSON.parse(open(row.value) || 'null');
  };
  const found = await read();
  if (found || config.node.role !== 'primary') return found || null;
  await pool.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [SEALED_KEY, seal(JSON.stringify(makeCertificate()))]
  );
  return read();
}

function writeFiles({ cert, key }) {
  fs.mkdirSync(config.kea.certDir, { recursive: true });
  for (const [name, text] of [['cert.pem', cert], ['key.pem', key]]) {
    const file = path.join(config.kea.certDir, name);
    try { if (fs.readFileSync(file, 'utf8') === text) continue; } catch { /* not there yet */ }
    fs.writeFileSync(file, text, { mode: 0o600 });
  }
}

// What this server's Kea has to do:
//   { serve: true, hook }  give out addresses, together with the other server
//   { serve: true }        give out addresses alone
//   { serve: false }       nothing: a standby that isn't the primary's partner, or
//                          an old primary after another server took over
// Fails until it is known whether that happened, so that Kea is left as it is.
async function role() {
  if (replaced.getState() === 'unknown') throw new Error(replaced.whyNot());
  if (replaced.getState() === 'replaced') return { serve: false };
  const pair = await members();
  const mine = pair && Object.values(pair).find(m => m.node_id === config.node.id);
  if (!mine) return { serve: config.node.role === 'primary' };
  const tls = await certificate();
  if (!tls) return { serve: config.node.role === 'primary' };
  writeFiles(tls);

  const peer = (member, kind) => ({
    name: member.node_id,
    role: kind,
    // Inside its container Kea can't listen on the server's own address.
    url: `https://${member === mine ? '0.0.0.0' : member.address}:${PORT}/`,
  });
  return {
    serve: true,
    hook: {
      library: HOOK,
      parameters: {
        'high-availability': [{
          'this-server-name': mine.node_id,
          mode: 'hot-standby',
          'heartbeat-delay':     3_000,
          'max-response-delay': 15_000, // silent for this long: the other one takes over
          'max-ack-delay':       5_000,
          'max-unacked-clients': 0,     // without first waiting for devices to fail
          'trust-anchor': `${KEA_CERT_DIR}/cert.pem`,
          'cert-file':    `${KEA_CERT_DIR}/cert.pem`,
          'key-file':     `${KEA_CERT_DIR}/key.pem`,
          'require-client-certs': true,
          'restrict-commands':    true, // only what the two need from each other
          'multi-threading': { 'enable-multi-threading': true, 'http-dedicated-listener': true },
          peers: [peer(pair.primary, 'primary'), peer(pair.standby, 'standby')],
        }],
      },
    },
  };
}

// Tells the other server's Kea something this one doesn't pass on by itself: it
// only copies what devices do, not what an admin does here.
async function tellPartner(command, args) {
  const [pair, tls] = [await members(), await certificate()];
  const partner = pair && Object.values(pair).find(m => m.node_id !== config.node.id);
  if (!partner || !tls) return;
  await axios.post(`https://${partner.address}:${PORT}/`, { command, service: ['dhcp4'], arguments: args }, {
    timeout: 4000,
    // Trusts only the shared certificate, which has no server name in it.
    httpsAgent: new https.Agent({ cert: tls.cert, key: tls.key, ca: tls.cert, checkServerIdentity: () => undefined }),
  });
}

// From Kea's own status: who gives out addresses now, and whether the other
// server could. → null when this server isn't part of a pair
function readStatus(keaStatus, pair, ownId) {
  const ha = keaStatus?.['high-availability']?.[0]?.['ha-servers'];
  if (!ha?.local || !pair) return null;
  const both    = [pair.primary, pair.standby];
  const mine    = both.find(m => m.node_id === ownId);
  const partner = both.find(m => m !== mine);
  if (!mine) return null;
  const serving = (ha.local.scopes || []).length > 0;
  const inTouch = ha.remote?.['last-state'] !== 'unavailable' && !ha.remote?.['communication-interrupted'];
  const partnerServes = (ha.remote?.['last-scopes'] || []).length > 0;
  const state = serving && !inTouch ? 'alone'
    : ha.local.state === 'hot-standby' && inTouch ? 'ready'
      : 'starting';
  return { state, active: serving ? mine.hostname : partnerServes ? partner.hostname : null, this_server: mine.hostname, partner: partner.hostname };
}

module.exports = { members, role, readStatus, tellPartner, makeCertificate, PORT };
