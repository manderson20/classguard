// An invite gives a new server the keys to the cluster.
// Needs the database; skipped without one.
process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http   = require('node:http');
const fs     = require('node:fs');
const os     = require('node:os');
const path   = require('node:path');
const { execFileSync } = require('node:child_process');
const jwt    = require('jsonwebtoken');
const config = require('../src/config');

const db = process.env.DATABASE_URL ? test : test.skip;
const tag = crypto.randomBytes(4).toString('hex');
let pool, server, base;
const tokens = {};

// The invite also holds this server's own certificate.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-invite-'));
process.env.TLS_CERT_DIR = dir;
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-days', '9', '-nodes',
  '-keyout', path.join(dir, 'node.key'), '-out', path.join(dir, 'node.pem'), '-subj', '/CN=node.classguard.internal'], { stdio: 'ignore' });
const tls_cert = fs.readFileSync(path.join(dir, 'node.pem'), 'utf8');
const joiner = crypto.createECDH('prime256v1');
joiner.generateKeys();
const pubkey = joiner.getPublicKey('base64');

before(async () => {
  if (!process.env.DATABASE_URL) return;
  ({ pool } = require('../src/db'));
  for (const role of ['admin', 'superadmin']) {
    const { rows: [u] } = await pool.query(
      `INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, $1, $3) RETURNING id, email, role`, [`${tag}-${role}`, `${role}@${tag}.example`, role]);
    tokens[role] = jwt.sign({ userId: u.id, email: u.email, role }, config.jwt.secret);
  }
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/ha', require('../src/routes/ha'));
  server = http.createServer(app).listen(0);
  base = `http://127.0.0.1:${server.address().port}/ha`;
});
after(async () => {
  if (!pool) return;
  await pool.query('DELETE FROM ha_invite_tokens WHERE label = $1', [tag]);
  await pool.query('DELETE FROM nodes WHERE node_id LIKE $1', [`%${tag}`]);
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%@${tag}.example`]);
  server.close();
});
const call = async (role, method, path, body) => {
  const res = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', ...(role && { authorization: `Bearer ${tokens[role]}` }) }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

db('only a super admin can see, make or remove invites, or change servers', async () => {
  for (const [method, path] of [['GET', '/invites'], ['POST', '/invites'], ['DELETE', '/invites/x'], ['PUT', '/nodes/x/role'], ['PUT', '/nodes/x/priority'], ['DELETE', '/nodes/x']]) {
    assert.equal((await call('admin', method, path, method === 'GET' ? undefined : {})).status, 403, `${method} ${path}`);
  }
  assert.equal((await call('admin', 'GET', '/nodes')).status, 200, 'looking is fine');
});

db('the token is shown once, stored as a hash, works once, and decides the role', async () => {
  const { body: made } = await call('superadmin', 'POST', '/invites', { label: tag, ha_role: 'standby' });
  assert.match(made.token, /^[0-9a-f]{64}\.[\w-]+$/);
  const { body: list } = await call('superadmin', 'GET', '/invites');
  const shown = list.find(i => i.id === made.id);
  assert.ok(shown.created_by_name);
  assert.ok(!('token' in shown));
  const { rows: [{ token: stored }] } = await pool.query('SELECT token FROM ha_invite_tokens WHERE id = $1', [made.id]);
  assert.ok(!made.token.includes(stored));

  const join = (token, extra = { tls_cert, pubkey }) => call(null, 'POST', '/join', { token, node_id: `n-${tag}`, hostname: `n-${tag}`, api_url: 'http://10.9.9.9:3001', ha_role: 'primary', ...extra });
  assert.equal((await join(stored)).status, 401, 'what is in the database is no use');
  assert.equal((await join(made.token, {})).status, 400, 'a server without a certificate is refused, and the invite stays unused');
  const joined = await join(made.token);
  assert.equal(joined.status, 201);
  assert.equal(joined.body.node.ha_role, 'standby');
  assert.equal((await join(made.token)).status, 401);
});

db('a new server needs the same version and a name of its own, and keeps its invite until then', async () => {
  const { body: made } = await call('superadmin', 'POST', '/invites', { label: tag, ha_role: 'standby' });
  const join = (extra) => call(null, 'POST', '/join', { token: made.token, node_id: `m-${tag}`, api_url: 'http://10.9.9.8:3001', version: config.version, request_replica: true, tls_cert, pubkey, ...extra });
  const older = await join({ version: '0.1.0' });
  assert.equal(older.status, 409);
  assert.match(older.body.error, /same version/);
  for (const node_id of [config.node.id, `n-${tag}`]) assert.equal((await join({ node_id })).body.name_taken, true);
  // Without an invite, nothing is said about the cluster.
  assert.equal((await join({ token: made.token.replace(/^./, c => (c === '0' ? '1' : '0')), node_id: config.node.id })).status, 401);
  assert.equal((await join({ request_replica: false })).status, 201);
});

db('only this server\'s own script gets the plan for joining', async () => {
  process.env.INTERNAL_SECRET ||= 'own-secret';
  for (const path of ['/join-plan', '/join-status']) assert.equal((await call(null, 'GET', path)).status, path === '/join-plan' ? 403 : 401);
  assert.equal((await call('superadmin', 'GET', '/join-plan')).status, 403);
  assert.equal((await call('admin', 'GET', '/join-status')).status, 403);
  const own = await fetch(`${base}/join-plan`, { headers: { 'x-internal-secret': process.env.INTERNAL_SECRET } });
  assert.deepEqual(await own.json(), { plan: null });
  const outside = await fetch(`${base}/join-plan`, { headers: { 'x-internal-secret': process.env.INTERNAL_SECRET, 'x-real-ip': '10.0.0.9' } });
  assert.equal(outside.status, 403);
});
