// Calls between ClassGuard's servers: only to the right server, only encrypted,
// and older servers keep working until everyone has been updated.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs    = require('node:fs');
const https = require('node:https');
const os    = require('node:os');
const path  = require('node:path');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.INTERNAL_SECRET = 'own-secret';
process.env.DB_WATCHDOG = 'off';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-link-'));
process.env.TLS_CERT_DIR = dir;
const makeCert = (name) => {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-days', '9', '-nodes',
    '-keyout', path.join(dir, `${name}.key`), '-out', path.join(dir, `${name}.pem`),
    '-subj', '/CN=node.classguard.internal', '-addext', 'subjectAltName=DNS:node.classguard.internal'], { stdio: 'ignore' });
  return { cert: fs.readFileSync(path.join(dir, `${name}.pem`), 'utf8'), key: fs.readFileSync(path.join(dir, `${name}.key`), 'utf8') };
};
const own = makeCert('node');
const other = makeCert('other');

const { pool } = require('../src/db');
const link = require('../src/services/clusterLink');
const KEYS = ['cluster_secret', 'cluster_secret_only', 'internal_secret'];
const set = (key, value) => pool.query(
  'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, value]);
const unset = () => pool.query('DELETE FROM settings WHERE key = ANY($1)', [KEYS]);

let server, node, seen, saved;
before(async () => {
  server = https.createServer(other, (req, res) => {
    seen.push({ url: req.url, secret: req.headers['x-internal-secret'] });
    if (req.url === '/moved') return res.writeHead(302, { Location: 'http://127.0.0.1:1/' }).end();
    res.setHeader('Content-Type', 'application/json').end('{"ok":true}');
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  node = { node_id: 'link-other', api_url: `https://127.0.0.1:${server.address().port}`, tls_cert: other.cert };
  if (HAS_DB) saved = (await pool.query('SELECT key, value FROM settings WHERE key = ANY($1)', [KEYS])).rows;
});
beforeEach(async () => { seen = []; if (HAS_DB) await unset(); });
after(async () => {
  server.closeAllConnections(); server.close();
  fs.rmSync(dir, { recursive: true });
  if (HAS_DB) {
    await unset();
    for (const { key, value } of saved) await set(key, value);
    await pool.query(`DELETE FROM nodes WHERE node_id LIKE 'link-%'`);
  }
  await pool.end();
});

test('an invite carries the certificate, and a shortened one is noticed', () => {
  const invite = link.makeInvite('abc123');
  assert.deepEqual(link.readInvite(` ${invite}\n`), { token: 'abc123', cert: link.cleanCert(own.cert) });
  assert.equal(link.readInvite('abc123').cert, null);
  assert.equal(link.readInvite(invite.slice(0, -20)).cert, null);
});

test('calls the server whose certificate it knows, with the cluster secret', options, async () => {
  await set('cluster_secret', 'shared');
  const { data } = await link.callServer(node, { path: '/api/x' });
  assert.deepEqual(data, { ok: true });
  assert.deepEqual(seen, [{ url: '/api/x', secret: 'shared' }]);
});

test('sends nothing to a server with another certificate', options, async () => {
  await set('cluster_secret', 'shared');
  await assert.rejects(link.callServer({ ...node, tls_cert: own.cert }, { path: '/api/x' }), { code: /SELF_SIGNED|VERIFY|CERT/ });
  assert.deepEqual(seen, []);
});

test('sends nothing while the certificate or the secret is not known', options, async () => {
  await assert.rejects(link.callServer(node, { path: '/api/x' }), link.NotReady);
  await set('cluster_secret', 'shared');
  await assert.rejects(link.callServer({ ...node, tls_cert: null }, { path: '/api/x' }), link.NotReady);
  assert.deepEqual(seen, []);
});

test('never follows a redirect, and an http address is still called over https', options, async () => {
  await set('cluster_secret', 'shared');
  await assert.rejects(link.callServer(node, { path: '/moved' }), { message: /302/ });
  // Port 443 of this machine, where nothing may be listening. Either way not the plain port.
  await assert.rejects(link.callServer({ ...node, api_url: `http://127.0.0.1:${server.address().port}` }, { path: '/api/y', timeout: 1000 }));
  assert.deepEqual(seen.map(s => s.url), ['/moved']);
});

test('older servers are accepted until every server has been updated', options, async () => {
  const from = (secret, outside) => link.whoCalls({ headers: { 'x-internal-secret': secret, ...(outside && { 'x-real-ip': '10.0.0.2' }) } });
  await set('internal_secret', 'primary-secret');
  await pool.query(`INSERT INTO nodes (node_id, hostname, ip, is_active) VALUES ('link-old', 'link-old', '0.0.0.0', true)
                    ON CONFLICT (node_id) WHERE node_id IS NOT NULL DO UPDATE SET tls_cert = NULL`);
  await link.keepUp();
  const { rows: [{ value: secret }] } = await pool.query(`SELECT value FROM settings WHERE key = 'cluster_secret'`);
  assert.ok(secret.length > 40);
  assert.equal(await from('own-secret'), 'local');
  assert.equal(await from('own-secret', true), 'older');
  assert.equal(await from('primary-secret', true), 'older');
  assert.equal(await from(secret, true), 'cluster');
  assert.equal(await from('wrong', true), null);
  assert.equal(await from(undefined, true), null);

  await link.rememberCert('link-old', 'not a certificate');
  await link.keepUp();
  assert.equal(await from('own-secret', true), 'older');

  await link.rememberCert('link-old', other.cert);
  // Other tests add servers of their own at the same time.
  await pool.query(`INSERT INTO settings (key, value) VALUES ('cluster_secret_only', 'true') ON CONFLICT (key) DO NOTHING`);
  await link.keepUp();
  assert.equal(await from('own-secret', true), null);
  assert.equal(await from('primary-secret', true), null);
  assert.equal(await from('own-secret'), 'local');
  assert.equal(await from(secret, true), 'cluster');
  const { rows: [again] } = await pool.query(`SELECT value FROM settings WHERE key = 'cluster_secret'`);
  assert.equal(again.value, secret);
});
