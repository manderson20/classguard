// An invite gives a new server the keys to the cluster.
// Needs the database; skipped without one.
process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http   = require('node:http');
const jwt    = require('jsonwebtoken');
const config = require('../src/config');

const db = process.env.DATABASE_URL ? test : test.skip;
const tag = crypto.randomBytes(4).toString('hex');
let pool, server, base;
const tokens = {};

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
  assert.match(made.token, /^[0-9a-f]{64}$/);
  const { body: list } = await call('superadmin', 'GET', '/invites');
  const shown = list.find(i => i.id === made.id);
  assert.ok(shown.created_by_name);
  assert.ok(!('token' in shown));
  const { rows: [{ token: stored }] } = await pool.query('SELECT token FROM ha_invite_tokens WHERE id = $1', [made.id]);
  assert.notEqual(stored, made.token);

  const join = (token) => call(null, 'POST', '/join', { token, node_id: `n-${tag}`, hostname: `n-${tag}`, api_url: 'http://10.9.9.9:3001', ha_role: 'primary' });
  assert.equal((await join(stored)).status, 401, 'what is in the database is no use');
  const joined = await join(made.token);
  assert.equal(joined.status, 201);
  assert.equal(joined.body.node.ha_role, 'standby');
  assert.equal((await join(made.token)).status, 401);
});
