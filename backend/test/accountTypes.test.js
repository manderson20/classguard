// A school's own account types, through the real API and database.
// Needs the migrated test database and Redis that CI provides; without
// DATABASE_URL (a plain `npm test` on a laptop) it is skipped.
const { test, before, after } = require('node:test');
const assert  = require('node:assert/strict');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

let base, server, pool, jwt, config, google, savedRules, turn;
const tag = `t${Date.now()}`;
const people = {};
const email = (name) => `${name}.types.${tag}@example.test`;

async function call(who, method, path, body) {
  const p = people[who];
  const res = await fetch(base + path, {
    method,
    headers: {
      authorization: `Bearer ${jwt.sign({ userId: p.id, email: p.email, role: p.role }, config.jwt.secret)}`,
      'content-type': 'application/json',
    },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function person(name, role, ou = null) {
  const { rows: [row] } = await pool.query(
    'INSERT INTO users (email, full_name, role, google_ou) VALUES ($1, $2, $3, $4) RETURNING id, email, role', [email(name), name, role, ou]
  );
  people[name] = row;
}

async function newType(name, base_role) {
  const { status, body } = await call('boss', 'POST', '/account-types', { name: `${name} ${tag}`, base_role });
  assert.equal(status, 201);
  return body;
}

const stored = async (name) => (await pool.query(
  'SELECT role, account_type_id, role_source FROM users WHERE id = $1', [people[name].id])).rows[0];
const setRules = (rules) => pool.query(
  `INSERT INTO settings (key, value) VALUES ('google_ou_role_rules', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
  [JSON.stringify(rules)]);

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  jwt    = require('jsonwebtoken');
  config = require('../src/config');
  google = require('../src/services/google');
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/users', require('../src/routes/users'));
  app.use('/account-types', require('../src/routes/accountTypes'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  // Test files run side by side, and neverLocked.test.js changes this setting too.
  turn = await pool.connect();
  await turn.query(`SELECT pg_advisory_lock(hashtext('test:google_ou_role_rules'))`);
  savedRules = (await pool.query(`SELECT value FROM settings WHERE key = 'google_ou_role_rules'`)).rows[0]?.value;
  await person('boss', 'superadmin');
  await person('admin', 'admin');
  await person('teacher', 'teacher');
  await person('para', 'student', `/${tag}/Paras`);
  await person('kid', 'student', `/${tag}/Kids`);
});

after(async () => {
  if (!HAS_DB) return;
  if (savedRules === undefined) await pool.query(`DELETE FROM settings WHERE key = 'google_ou_role_rules'`);
  else await pool.query(`UPDATE settings SET value = $1 WHERE key = 'google_ou_role_rules'`, [savedRules]);
  await turn.query('SELECT pg_advisory_unlock_all()');
  turn.release();
  await pool.query('DELETE FROM account_types WHERE name LIKE $1', [`%${tag}`]);
  await pool.query('UPDATE users SET is_active = false WHERE id = ANY($1)', [Object.values(people).map(p => p.id)]);
  server.close();
});

test('names are checked, and built-in ones are taken', options, async () => {
  const post = (body) => call('boss', 'POST', '/account-types', body);
  assert.equal((await post({ name: ' Staff ', base_role: 'staff' })).status, 400);
  assert.equal((await post({ name: '', base_role: 'staff' })).status, 400);
  assert.equal((await post({ name: `Boss ${tag}`, base_role: 'admin' })).status, 400, 'a type can never carry admin access');
  const type = await newType('Coach', 'staff');
  assert.equal((await post({ name: `COACH ${tag}`, base_role: 'staff' })).status, 409);
  assert.equal((await call('boss', 'PATCH', `/account-types/${type.id}`, { name: `Trainer ${tag}`, base_role: 'student' })).status, 400);
  const renamed = await call('boss', 'PATCH', `/account-types/${type.id}`, { name: `Trainer ${tag}` });
  assert.deepEqual([renamed.status, renamed.body.name, renamed.body.base_role], [200, `Trainer ${tag}`, 'staff']);
  assert.equal((await call('boss', 'PATCH', '/account-types/nope', { name: 'x' })).status, 404);
});

test('the account types permission decides who manages them', options, async () => {
  const add = await call('admin', 'POST', '/account-types', { name: `Sub ${tag}`, base_role: 'teacher' });
  assert.equal(add.status, 201, 'the Admin role has it');
  assert.equal((await call('teacher', 'GET', '/account-types')).status, 403);
  assert.equal((await call('teacher', 'POST', '/account-types', { name: `T ${tag}`, base_role: 'staff' })).status, 403);
  assert.equal((await call('admin', 'PUT', `/users/${people.kid.id}/roles`, { account_type_id: add.body.id })).status, 403, 'assigning one does not follow from it');
});

test('a type sets the role it is based on, and deleting it keeps that role', options, async () => {
  const type = await newType('Nurse', 'staff');
  const put = (body) => call('boss', 'PUT', `/users/${people.kid.id}/roles`, body);
  assert.equal((await put({ role: 'superadmin', account_type_id: type.id })).body.role, 'staff', 'the type decides, not the role sent along');
  assert.deepEqual(await stored('kid'), { role: 'staff', account_type_id: type.id, role_source: 'manual' });

  const list = await call('boss', 'GET', `/users?account_type_id=${type.id}`);
  assert.deepEqual(list.body.users.map(u => [u.email, u.account_type.name]), [[email('kid'), `Nurse ${tag}`]]);
  assert.equal((await call('boss', 'GET', `/users/${people.kid.id}`)).body.account_type.id, type.id);
  const { body: types } = await call('admin', 'GET', '/account-types');
  assert.equal(types.find(t => t.id === type.id).user_count, 1);

  assert.equal((await call('boss', 'DELETE', `/account-types/${type.id}`)).status, 200);
  assert.deepEqual(await stored('kid'), { role: 'staff', account_type_id: null, role_source: 'manual' });
  assert.equal((await put({ account_type_id: type.id })).status, 400);
  assert.equal((await put({ role: 'student' })).status, 200);
  assert.equal((await stored('kid')).role, 'student');
});

test('Google OU rules can give a type, and survive its deletion', options, async (t) => {
  const type = await newType('Paraprofessional', 'staff');
  await setRules([{ ouPrefix: `/${tag}`, role: 'student' }, { ouPrefix: `/${tag}/Paras`, role: 'staff', typeId: type.id }]);
  await google.backfillRolesFromOu(people.boss.id);
  assert.deepEqual(await stored('para'), { role: 'staff', account_type_id: type.id, role_source: 'auto' });
  assert.equal((await stored('kid')).role, 'student');
  assert.equal((await google.backfillRolesFromOu(people.boss.id)).changed, 0, 'a second run has nothing to do');

  // The directory sync itself, with a stand-in for Google
  // It would turn off every account that isn't in this list, and with it the
  // accounts of the test files running beside this one. rosterSync.test.js
  // covers that part.
  const query = pool.query;
  t.mock.method(pool, 'query', function (sql, ...rest) {
    return /UPDATE users SET is_active = false/.test(sql) ? Promise.resolve({ rows: [], rowCount: 0 }) : query.call(this, sql, ...rest);
  });
  const sync = () => google.syncUsers({ users: { list: async () => ({ data: { users: [
    { id: `g-new-${tag}`, primaryEmail: email('new'), orgUnitPath: `/${tag}/Paras/North` },
    { id: `g-kid-${tag}`, primaryEmail: email('kid'), orgUnitPath: `/${tag}/Paras` },
  ] } }) } }, people.boss.id);
  await sync();
  people.new = (await pool.query('SELECT id, email, role FROM users WHERE email = $1', [email('new')])).rows[0];
  assert.deepEqual(await stored('new'), { role: 'staff', account_type_id: type.id, role_source: 'auto' });
  assert.deepEqual(await stored('kid'), { role: 'student', account_type_id: null, role_source: 'manual' }, 'a manual choice stays');

  await call('boss', 'DELETE', `/account-types/${type.id}`);
  await sync();
  assert.deepEqual(await stored('new'), { role: 'staff', account_type_id: null, role_source: 'auto' });
});

test('whether screens can be locked follows how a type is treated', options, async () => {
  const { includesNeverLocked } = require('../src/services/neverLocked');
  const aide  = await newType('Aide', 'staff');
  const guest = await newType('Exchange student', 'student');
  const never = async (type) => {
    await call('boss', 'PUT', `/users/${people.kid.id}/roles`, { account_type_id: type.id });
    return includesNeverLocked([people.kid.id]);
  };
  await pool.query('UPDATE users SET google_ou = $1 WHERE id = $2', [`/${tag}/Guests`, people.kid.id]);
  await setRules([{ ouPrefix: `/${tag}/Guests`, role: 'student', typeId: guest.id, canLock: true }]);
  assert.equal(await never(aide), true, 'treated as staff');
  assert.equal(await never(guest), false, 'treated as a student');
  await setRules([{ ouPrefix: `/${tag}/Guests`, role: 'student', typeId: guest.id, canLock: false }]);
  assert.equal(await never(guest), true, 'the OU says never');
});
