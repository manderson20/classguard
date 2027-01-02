// Who may sign in with Google, through the website and the extension.
// Needs the database; skipped without one.
/* global Response */
process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http   = require('node:http');

const { isOurClient } = require('../src/services/googleSignIn');

const EXT = '111-ext.apps.googleusercontent.com';
const WEB = '222-web.apps.googleusercontent.com';

test('only tokens made for ClassGuard count', () => {
  const ours = { clientId: WEB, extensionClientId: EXT };
  assert.ok(isOurClient(EXT, ours));
  assert.ok(isOurClient(WEB, ours));
  assert.ok(isOurClient('111-older.apps.googleusercontent.com', ours), 'an extension from before the client ID changed');
  assert.ok(!isOurClient('333-other.apps.googleusercontent.com', ours));
  assert.ok(!isOurClient('1111-x.apps.googleusercontent.com', ours));
  assert.ok(!isOurClient('', ours));
  assert.ok(!isOurClient('333-other.apps.googleusercontent.com', { clientId: null, extensionClientId: null }));
});

const db = process.env.DATABASE_URL ? test : test.skip;
const tag = crypto.randomBytes(4).toString('hex');
const SCHOOL = `${tag}.example`;
let pool, server, base, google;
let settings = {};
const realFetch = globalThis.fetch;

before(async () => {
  if (!process.env.DATABASE_URL) return;
  ({ pool } = require('../src/db'));
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/extension', require('../src/routes/extension'));
  server = http.createServer(app).listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  mock.method(globalThis, 'fetch', async (url, opts) => {
    if (String(url).startsWith(base)) return realFetch(url, opts);
    if (!google) return new Response('{}', { status: 400 });
    return Response.json(String(url).includes('tokeninfo') ? { aud: google.aud, azp: google.aud } : google.profile);
  });
  // Other test files use the same database, so these settings are only pretended.
  const realQuery = pool.query.bind(pool);
  mock.method(pool, 'query', (sql, ...rest) => (/FROM settings/.test(sql)
    ? Promise.resolve({ rows: Object.entries(settings).map(([key, value]) => ({ key, value })) }) : realQuery(sql, ...rest)));
});
after(async () => {
  if (!pool) return;
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`%${tag}%`]);
  server.close();
});
beforeEach(() => {
  settings = { extension_oauth_client_id: EXT, google_workspace_domain: `other.example, ${SCHOOL}` };
});

const person = (name, over) => ({ sub: `${tag}-${name}`, email: `${name}@${SCHOOL}`, email_verified: true, hd: SCHOOL, name, ...over });
const signIn = async (aud, profile) => {
  google = { aud, profile };
  const res = await realFetch(`${base}/extension/auth`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"access_token":"t"}' });
  return { status: res.status, body: await res.json() };
};
const exists = async (email) => (await pool.query('SELECT 1 FROM users WHERE email = $1', [email])).rowCount === 1;

db('a student signs in with the domain set only in Settings', async () => {
  const { status, body } = await signIn(EXT, person('student'));
  assert.equal(status, 200);
  assert.equal(body.user.role, 'student');
});

db("a token made for another app can't be used, even for someone with an account", async () => {
  await pool.query(`INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, 'Boss', 'superadmin')`, [`${tag}-boss`, `boss@${SCHOOL}`]);
  assert.equal((await signIn('333-game.apps.googleusercontent.com', person('boss'))).status, 403);
  assert.equal((await signIn(undefined, person('boss'))).status, 403);
  assert.equal((await signIn(EXT, person('boss'))).status, 200);
});

db('outside and unverified accounts are refused and get no account', async () => {
  const outside = `out-${tag}@gmail.example`;
  assert.equal((await signIn(EXT, { sub: `${tag}-o`, email: outside, email_verified: true, name: 'O' })).status, 403);
  assert.ok(!await exists(outside));
  assert.equal((await signIn(EXT, person('unverified', { email_verified: false }))).status, 403);
});

db("with no domain set, the school's own people still get in and strangers don't", async () => {
  settings.google_workspace_domain = null;
  const email = `old-${tag}@old-${tag}.example`;
  await pool.query(`INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, 'Old', 'student')`, [`${tag}-old`, email]);
  assert.equal((await signIn(EXT, { sub: `${tag}-old`, email, email_verified: true, name: 'Old' })).status, 200, 'already has an account');
  assert.equal((await signIn(EXT, person('new1'))).status, 403, 'nobody from that domain yet');
  await pool.query(`INSERT INTO users (google_id, email, full_name, role, google_ou) VALUES ($1, $2, 'Synced', 'student', '/Students')`, [`${tag}-s`, `synced@${SCHOOL}`]);
  assert.equal((await signIn(EXT, person('new1'))).status, 200, 'same domain as people from the Google sync');
  assert.equal((await signIn(EXT, { ...person('fake'), hd: undefined })).status, 403, 'not a school-managed Google account');
});

db("students get in when only the staff's domain is set, if the Google sync knows theirs", async () => {
  settings.google_workspace_domain = 'staff.example';
  const domain = `students.${tag}.example`;
  const student = { sub: `${tag}-st`, email: `st@${domain}`, email_verified: true, hd: domain, name: 'St' };
  assert.equal((await signIn(EXT, student)).status, 403);
  await pool.query(`INSERT INTO users (google_id, email, full_name, role, google_ou) VALUES ($1, $2, 'Mate', 'student', '/Students')`, [`${tag}-mate`, `mate@${domain}`]);
  assert.equal((await signIn(EXT, student)).status, 200);
});
