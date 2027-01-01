// Ending sign-ins, and password sign-in for the emergency account only. Through
// the real API and database, so it needs the migrated test database and Redis.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };
process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

const tag = `s${Date.now()}`;
const people = {};
const PASSWORD = 'correct horse 42';
let base, server, query, jwt, config, signIns, savedOnly;

async function call(token, method, path, body) {
  const res = await fetch(base + path, {
    method, body: body && JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const signIn = (name) => call(null, 'POST', '/auth/login', { email: people[name].email, password: PASSWORD });
const works  = async (token) => (await call(token, 'GET', '/auth/me')).status === 200;
const pause  = () => new Promise(done => setTimeout(done, 5));

before(async () => {
  if (!HAS_DB) return;
  ({ query } = require('../src/db'));
  jwt = require('jsonwebtoken');
  config = require('../src/config');
  signIns = require('../src/services/signIns');
  const { hashPassword } = require('../src/services/passwordHash');
  const express = require('express');
  const app = express();
  app.use(express.json());
  for (const file of ['auth', 'users', 'settings', 'impersonation']) app.use(`/${file}`, require(`../src/routes/${file}`));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const [name, role] of [['boss', 'superadmin'], ['second', 'superadmin'], ['admin', 'admin'], ['teacher', 'teacher']]) {
    people[name] = (await query(
      `INSERT INTO users (email, full_name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING id, email, role`,
      [`${name}.${tag}@example.test`, `${name} Test`, role, hashPassword(PASSWORD)])).rows[0];
  }
  savedOnly = (await query('SELECT value FROM settings WHERE key = $1', [signIns.ONLY_KEY])).rows[0]?.value;
});

after(async () => {
  if (!HAS_DB) return;
  await query('DELETE FROM settings WHERE key = $1', [signIns.ONLY_KEY]);
  if (savedOnly) await signIns.setEmergencyAccount(savedOnly, null);
  await query(`DELETE FROM settings WHERE key = ANY($1) AND value = $2`, [['google_client_id', 'google_client_secret', 'google_redirect_uri'], tag]);
  await query('UPDATE users SET is_active = false WHERE id = ANY($1)', [Object.values(people).map(p => p.id)]);
  server.close();
});

test('signing out ends the sign-ins on other devices, and a new one works at once', options, async () => {
  const here = (await signIn('admin')).body.token, there = (await signIn('admin')).body.token;
  const other = (await signIn('teacher')).body.token;
  assert.ok(await works(here) && await works(there));
  await pause();
  assert.equal((await call(here, 'DELETE', '/auth/logout')).status, 204);
  assert.equal(await works(here), false);
  assert.equal(await works(there), false);
  assert.ok(await works(other), 'nobody else is signed out');
  await pause();
  assert.ok(await works((await signIn('admin')).body.token), 'even within the same second');
});

test('a token from before this update, without `at`, ends too', options, async () => {
  const old = jwt.sign({ userId: people.teacher.id, role: 'teacher', iat: Math.floor(Date.now() / 1000) - 60 }, config.jwt.secret);
  assert.ok(await works(old));
  await signIns.endAll(people.teacher.id);
  assert.equal(await works(old), false);
});

test('signing out without a sign-in changes nothing', options, async () => {
  const token = (await signIn('admin')).body.token;
  assert.equal((await call(null, 'DELETE', '/auth/logout')).status, 401);
  assert.ok(await works(token));
});

test('a new password ends the sign-ins, except where the person changed their own', options, async () => {
  const boss = (await signIn('boss')).body.token, elsewhere = (await signIn('boss')).body.token;
  const admin = (await signIn('admin')).body.token;
  await pause();
  const forAdmin = await call(boss, 'PUT', `/users/${people.admin.id}/password`, { password: PASSWORD });
  assert.equal(forAdmin.status, 200);
  assert.equal(forAdmin.body.token, undefined, 'never a token for someone else');
  assert.equal(await works(admin), false);
  const own = await call(boss, 'PUT', `/users/${people.boss.id}/password`, { password: PASSWORD });
  assert.equal(await works(elsewhere), false);
  assert.ok(await works(own.body.token));
});

test("viewing as a teacher ends with the administrator's sign-in, not the teacher's", options, async () => {
  const view = () => jwt.sign({ userId: people.teacher.id, role: 'teacher', at: Date.now(),
    impersonatedBy: { id: people.second.id, name: 'second' } }, config.jwt.secret, { expiresIn: '5m' });
  const first = view();
  await pause();
  await signIns.endAll(people.teacher.id);
  assert.ok(await works(first), 'the teacher signing out leaves it');
  await call(first, 'DELETE', '/auth/logout');
  assert.ok(await works(first), 'leaving the view signs nobody out');
  await signIns.endAll(people.second.id);
  assert.equal(await works(first), false);
});

test('password sign-in can be limited to one account that is proven to work', options, async () => {
  const boss = (await signIn('boss')).body.token;
  const admin = (await signIn('admin')).body.token;
  const limit = (body, token = boss) => call(token, 'PUT', '/settings/password-sign-in', body);
  const second = people.second.id;
  assert.equal((await call(admin, 'GET', '/settings/password-sign-in')).status, 403, 'super admins only');
  assert.equal((await limit({ account_id: second, password: PASSWORD }, admin)).status, 403);

  const state = (await call(boss, 'GET', '/settings/password-sign-in')).body;
  assert.equal(JSON.stringify(state).includes('password_hash'), false);
  if (!state.google) {
    assert.equal((await limit({ account_id: second, password: PASSWORD })).status, 409, 'not without Google sign-in');
    for (const key of ['google_client_id', 'google_client_secret', 'google_redirect_uri']) {
      await query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, tag]);
    }
  }
  assert.equal((await limit({ account_id: second, password: 'wrong' })).status, 400);
  assert.equal((await limit({ account_id: people.admin.id, password: PASSWORD })).status, 400, 'not an admin');
  assert.equal((await signIn('admin')).status, 200, 'refused changes change nothing');

  const on = await limit({ account_id: second, password: PASSWORD });
  assert.equal(on.status, 200);
  assert.equal(on.body.only.id, second);
  assert.equal((await signIn('second')).status, 200);
  assert.equal((await signIn('admin')).status, 403);
  assert.equal((await call(null, 'POST', '/auth/login', { email: people.admin.email, password: 'wrong' })).status, 401, 'says nothing to someone guessing');
  assert.ok(await works(admin), 'who is signed in stays signed in');

  await query('UPDATE users SET is_active = false WHERE id = $1', [second]);
  assert.equal((await signIn('admin')).status, 200, 'nobody is locked out when that account is gone');
  await query('UPDATE users SET is_active = true WHERE id = $1', [second]);
  assert.equal((await signIn('admin')).status, 403);
  assert.equal((await limit({ account_id: null })).body.only, null);
  assert.equal((await signIn('admin')).status, 200);
});
