// How ClassGuard's servers call each other.
//
// Every server makes its own key pair (frontend/docker-entrypoint-tls.sh) and
// nginx uses it only for calls under the name below. Its certificate is kept in
// nodes.tls_cert, and a call goes through only when the other side presents
// exactly that certificate. It is separate from the website's certificate, so
// renewing or replacing that one doesn't matter here. There is no way around it:
// while a server's certificate isn't known, nothing is sent to it.
//
// Nothing has to be trusted on first sight:
//  - A standby gets the primary's certificate and the cluster secret through the
//    database copy, which both sides authenticate with its password.
//  - The primary gets a standby's certificate from the standby itself, which has
//    to use the cluster secret to report it.
//  - A new server gets the primary's certificate inside the invite.
// A server that gets a new certificate (its volume was deleted) announces it the
// same way, within a minute.
//
// Checks without a secret or data (/health, role-check, can-reach-primary) don't
// go through here. They decide about failover, and a problem with a certificate
// must never look like a server that is down.
const axios  = require('axios');
const crypto = require('crypto');
const fs     = require('fs');
const https  = require('https');
const path   = require('path');
const { pool } = require('../db');
const config = require('../config');

const LINK_NAME = 'node.classguard.internal'; // also in frontend/nginx.conf
const CERT_FILE = () => path.join(process.env.TLS_CERT_DIR || '/app/certs', 'node.pem');

class NotReady extends Error {}

const setting = async (key) => (await pool.query('SELECT value FROM settings WHERE key = $1', [key])).rows[0]?.value || null;

// ---------------------------------------------------------------------------
// Certificates
// ---------------------------------------------------------------------------
// Null unless it is one readable certificate.
function cleanCert(pem) {
  try {
    return new crypto.X509Certificate(String(pem)).toString();
  } catch {
    return null;
  }
}

function ownCert() {
  try {
    return cleanCert(fs.readFileSync(CERT_FILE(), 'utf8'));
  } catch {
    return null; // the web container hasn't made it yet
  }
}

// to_jsonb, because a standby can run this before the primary has added the column.
const NODES = `SELECT node_id, hostname, api_url, ha_role, is_active, to_jsonb(nodes)->>'tls_cert' AS tls_cert FROM nodes`;

const agents = new Map(); // certificate -> agent, so that connections are reused
function agentFor(cert) {
  if (!agents.has(cert)) {
    if (agents.size > 50) agents.clear();
    agents.set(cert, new https.Agent({ ca: cert, servername: LINK_NAME, minVersion: 'TLSv1.2', keepAlive: true, keepAliveMsecs: 10_000 }));
  }
  return agents.get(cert);
}

// A server's address in the nodes table is usually http://<its IP>.
function secureOrigin(apiUrl) {
  const url = new URL(apiUrl);
  return `https://${url.hostname}:${(url.protocol === 'https:' && url.port) || 443}`;
}

const send = (apiUrl, cert, { method = 'get', path: where, data, headers, timeout = 5000, validateStatus, responseType, maxContentLength }) => axios.request({
  method, url: secureOrigin(apiUrl) + where, data, timeout,
  headers: { ...headers, Host: LINK_NAME },
  httpsAgent: agentFor(cert), maxRedirects: 0, proxy: false,
  ...(validateStatus && { validateStatus }), ...(responseType && { responseType }), ...(maxContentLength && { maxContentLength }),
});

// ---------------------------------------------------------------------------
// Calls
// ---------------------------------------------------------------------------
// node: a row with api_url and node_id. Headers are only for passing on who asks.
async function callServer(node, options) {
  const cert = node.tls_cert || (await pool.query(`${NODES} WHERE node_id = $1`, [node.node_id])).rows[0]?.tls_cert;
  const secret = await setting('cluster_secret');
  if (!node.api_url || !cert || !secret) {
    throw new NotReady(`There is no encrypted connection to ${node.hostname || node.node_id} yet. It starts by itself once every server has been updated.`);
  }
  return send(node.api_url, cert, { ...options, headers: { ...options.headers, 'x-internal-secret': secret } });
}

// The first call of a server that joins, before it shares a database with the primary.
function callWithInvite(apiUrl, cert, options) {
  return send(apiUrl, cert, options);
}

// The invite an admin copies to the new server: the token, and the certificate
// of the server that made it.
function makeInvite(token) {
  const cert = ownCert();
  if (!cert) throw new NotReady('This server\'s own certificate isn\'t there yet. Try again in a minute.');
  return `${token}.${new crypto.X509Certificate(cert).raw.toString('base64url')}`;
}
function readInvite(invite) {
  const [token, der] = String(invite).trim().split('.');
  if (!der) return { token, cert: null };
  const pem = `-----BEGIN CERTIFICATE-----\n${Buffer.from(der, 'base64url').toString('base64').replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----`;
  return { token, cert: cleanCert(pem) };
}

// ---------------------------------------------------------------------------
// Who may call
// ---------------------------------------------------------------------------
const same = (a, b) => {
  const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return !!a && !!b && crypto.timingSafeEqual(digest(a), digest(b));
};

// 'local' for a service on this server, 'cluster' for another server, or null.
//
// Services on this server use INTERNAL_SECRET and call the API directly. Other
// servers come in through nginx, which adds X-Real-IP, and use the cluster
// secret. Servers from before that existed use INTERNAL_SECRET from outside too.
// That is accepted until every server has been updated, and never again after.
async function whoCalls(req) {
  const given = req.headers['x-internal-secret'];
  if (!given) return null;
  const outside = req.headers['x-real-ip'] || req.headers['x-forwarded-for'];
  const isOwn = same(given, process.env.INTERNAL_SECRET);
  if (isOwn && !outside) return 'local';
  if (same(given, await setting('cluster_secret'))) return 'cluster';
  if (await setting('cluster_secret_only')) return null;
  return isOwn || same(given, await setting('internal_secret')) ? 'older' : null;
}

// ---------------------------------------------------------------------------
// Upkeep, with every heartbeat
// ---------------------------------------------------------------------------
// On the primary: its own certificate, the secret, and the end of the old one.
async function keepUp() {
  const cert = ownCert();
  if (cert) await pool.query('UPDATE nodes SET tls_cert = $2 WHERE node_id = $1 AND tls_cert IS DISTINCT FROM $2', [config.node.id, cert]);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('cluster_secret', $1) ON CONFLICT (key) DO NOTHING`,
    [crypto.randomBytes(32).toString('base64url')]);
  const { rowCount } = await pool.query(
    `INSERT INTO settings (key, value)
     SELECT 'cluster_secret_only', 'true'
     WHERE NOT EXISTS (SELECT 1 FROM nodes WHERE node_id <> $1 AND is_active AND tls_cert IS NULL)
     ON CONFLICT (key) DO NOTHING`,
    [config.node.id]);
  if (rowCount) console.log('[cluster] every server has been updated: only the new cluster secret is accepted now');
}

async function rememberCert(nodeId, pem) {
  const cert = cleanCert(pem);
  if (cert) await pool.query('UPDATE nodes SET tls_cert = $2 WHERE node_id = $1 AND tls_cert IS DISTINCT FROM $2', [nodeId, cert]);
}

// What this server last found out about its connection to each of the others it
// calls: the primary to every standby, and a standby to the primary.
let links = [];
async function checkLinks() {
  const { rows } = await pool.query(`${NODES} WHERE node_id <> $1 AND is_active AND api_url IS NOT NULL`, [config.node.id]);
  const peers = config.node.role === 'primary' ? rows : rows.filter(n => n.ha_role === 'primary');
  links = await Promise.all(peers.map(async (node) => {
    const link = { node_id: node.node_id, name: node.hostname || node.node_id };
    try {
      // Any answer will do: it can only have come over the verified connection. A
      // server that joined without a copy of the database refuses the secret.
      const { status, data } = await callServer(node, { path: '/api/v1/ha/link-check', timeout: 4000, validateStatus: () => true });
      return { ...link, state: 'encrypted', extensionId: status === 200 ? data.extension_id : undefined, copy: status === 200 ? data.copy : undefined };
    } catch (err) {
      const up = await axios.get(`${node.api_url}/health`, { timeout: 3000 }).then(() => true, () => false);
      if (!up) return { ...link, state: 'offline' };
      if (err instanceof NotReady) return { ...link, state: 'waiting' };
      return { ...link, state: 'failed', problem: err.code || err.message };
    }
  }));
}
const getLinks = () => links;
// A server that is off is reported elsewhere.
const linksNotEncrypted = () => links.filter(l => l.state === 'waiting' || l.state === 'failed').length;

module.exports = {
  NotReady, ownCert, cleanCert, callServer, callWithInvite, makeInvite, readInvite, same, whoCalls,
  keepUp, rememberCert, checkLinks, getLinks, linksNotEncrypted,
};
