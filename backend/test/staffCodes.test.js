// Each staff member's own override code: making it, what a Mac gets, and what
// a Mac reports. Skipped without DATABASE_URL.
const { test, before, after } = require('node:test');
const assert  = require('node:assert/strict');
const crypto  = require('node:crypto');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { pool } = require('../src/db');
const events = require('../src/events');
const codes  = require('../src/services/staffCodes');

const tag    = `O${Date.now()}`;
const SERIAL = `${tag}-KID`;
const KEY    = 'e'.repeat(64);
const people = {};
const EXPECTED = {
  hash:        '64d07d9b9efc21364fa94d20804b03405ad96e1cda25aff921b7a3e674abf5c8',
  fingerprint: 'f38f56a6e2fb2b906b285363980e7bdac0ff3ca3896cec6b8fd53250c1108dd1',
  proof:       '1967221a5919fb0d72522ef5cc56ccec5f81b30595da52a0f6fd2861a7887b0c',
};
let base, server, enrollment, salt, roleId;

async function call(who, method, path, body, claims = {}) {
  const jwt = require('jsonwebtoken');
  const p = people[who];
  const token = jwt.sign({ userId: p.id, email: p.email, role: p.role, ...claims }, require('../src/config').jwt.secret);
  const res = await fetch(base + path, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function mac(path, body = {}, key = KEY) {
  const res = await fetch(`${base}/mac-app/${path}`, {
    method: 'POST',
    headers: { 'X-ClassGuard-Key': enrollment, 'content-type': 'application/json', 'X-ClassGuard-Device-Key': key },
    body: JSON.stringify({ serial_number: SERIAL, ...body }),
  });
  return { status: res.status, body: await res.json() };
}
// What the app does with a code that someone types (StaffCode.swift).
async function type(code, screen, { secondsAgo = 0, id = crypto.randomUUID() } = {}) {
  const hash = await codes.slowHash(code, salt);
  const usedAt = Math.floor(Date.now() / 1000) - secondsAgo;
  return { id, screen, used_at: usedAt, ok: true, proof: codes.sign(hash, { id, serial: SERIAL, screen, usedAt }) };
}
const worksOn = async (code) => {
  const { staff_codes: given } = (await mac('check-in')).body;
  const print = codes.fingerprint(await codes.slowHash(code, given.salt), SERIAL);
  return { lock: given.lock.includes(print), setup: given.setup.includes(print) };
};
const logged = async (id) => (await pool.query('SELECT staff_id, student_id, screen, ok FROM mac_override_log WHERE id = $1', [id])).rows[0];
const lock = () => require('../src/services/macControl').lock(people.kid.id, null);

before(async () => {
  if (!HAS_DB) return;
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/mac-app', require('../src/routes/macApp'));
  app.use('/staff-codes', require('../src/routes/staffCodes'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  ({ rows: [{ enrollment_key: enrollment, override_salt: salt }] } = await pool.query('SELECT enrollment_key, override_salt FROM mac_app_config'));
  for (const [name, role] of [['boss', 'superadmin'], ['teacher', 'teacher'], ['other', 'teacher'], ['tech', 'staff'], ['clerk', 'staff'], ['kid', 'student']]) {
    ({ rows: [people[name]] } = await pool.query(
      'INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id, email, role',
      [`${name}.${tag}@example.test`.toLowerCase(), name, role]));
  }
  ({ rows: [{ id: roleId }] } = await pool.query('INSERT INTO custom_roles (name) VALUES ($1) RETURNING id', [`${tag} tech`]));
  await pool.query(`INSERT INTO custom_role_permissions (role_id, permission_key) VALUES ($1, 'mac_setup_pause.edit')`, [roleId]);
  await pool.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [people.tech.id, roleId]);
  await pool.query(
    `INSERT INTO integration_devices (source, external_id, serial_number, assigned_email) VALUES ('mosyle', $1, $1, $2)`, [SERIAL, people.kid.email]);
  await mac('check-in');
});

after(async () => {
  if (!HAS_DB) return;
  const ids = Object.values(people).map(p => p.id);
  await pool.query('DELETE FROM mac_override_log WHERE serial_number = $1', [SERIAL]);
  await pool.query('DELETE FROM staff_override_codes WHERE user_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM mac_screen_locks WHERE student_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM mac_app_devices WHERE serial_number = $1', [SERIAL]);
  await pool.query('DELETE FROM integration_devices WHERE external_id = $1', [SERIAL]);
  await pool.query('DELETE FROM custom_roles WHERE id = $1', [roleId]);
  await pool.query('UPDATE users SET is_active = false WHERE id = ANY($1)', [ids]);
  server.closeAllConnections();
  server.close();
});

test('hash, fingerprint and signature match the Mac app', async () => {
  // mac-app/Tests/ClassGuardCoreTests/StaffCodeTests.swift checks the same values.
  const hash = await codes.slowHash('K7M-9XQ-4TO', 'salt');
  assert.equal(hash, await codes.slowHash('k7m9xq4t0', 'salt'), 'capitals, dashes and the letter o do not matter');
  assert.equal(hash, EXPECTED.hash);
  assert.equal(codes.fingerprint(hash, 'SERIAL1'), EXPECTED.fingerprint);
  assert.equal(codes.sign(hash, { id: '11111111-2222-3333-4444-555555555555', serial: 'SERIAL1', screen: 'lock', usedAt: 1_800_000_000 }), EXPECTED.proof);
});

test('everyone makes their own, and nobody sees another person\'s', options, async () => {
  assert.deepEqual((await call('teacher', 'GET', '/staff-codes/mine')).body, { code: null, is_on: true });
  const { body: { code } } = await call('teacher', 'POST', '/staff-codes/mine');
  assert.match(code, /^[0-9a-z]{3}-[0-9a-z]{3}-[0-9a-z]{3}$/);
  assert.equal((await call('teacher', 'GET', '/staff-codes/mine')).body.code, code);
  assert.equal((await call('clerk', 'GET', '/staff-codes/mine')).status, 403);
  assert.equal((await call('teacher', 'GET', '/staff-codes')).status, 403);
  assert.equal((await call('teacher', 'GET', '/staff-codes/log')).status, 403);
  assert.equal((await call('teacher', 'GET', '/staff-codes/mine', undefined, { impersonatedBy: { id: people.boss.id } })).status, 403);

  const list = await call('boss', 'GET', '/staff-codes');
  assert.ok(list.body.some(p => p.id === people.teacher.id));
  assert.ok(!JSON.stringify(list.body).includes(code));
  const { rows: [saved] } = await pool.query('SELECT * FROM staff_override_codes WHERE user_id = $1', [people.teacher.id]);
  assert.ok(!JSON.stringify(saved).includes(code.replaceAll('-', '')), 'not readable in the database');
});

test('a teacher\'s code ends locks on any student\'s Mac, and setup needs its own permission', options, async () => {
  const { body: { code: teacher } } = await call('teacher', 'GET', '/staff-codes/mine');
  const { body: { code: tech } } = await call('tech', 'POST', '/staff-codes/mine');
  assert.deepEqual(await worksOn(teacher), { lock: true, setup: false });
  assert.deepEqual(await worksOn(tech), { lock: true, setup: true });
  assert.deepEqual(await worksOn('wrong-code'), { lock: false, setup: false });
  assert.equal((await mac('check-in', {}, 'f'.repeat(64))).body.staff_codes, null, 'only with the Mac\'s own key');
  assert.equal((await mac('check-in', {})).body.unlock_code_hash, undefined);
});

test('a use unlocks the student everywhere and shows whose code it was', options, async () => {
  const { body: { code } } = await call('teacher', 'GET', '/staff-codes/mine');
  const unlocked = [];
  const listen = ({ studentId }) => { if (studentId === people.kid.id) unlocked.push(studentId); };
  events.on('teacher:unlock_request', listen);
  try {
    await lock();
    const use = await type(code, 'lock');
    assert.equal((await mac('override', use, 'f'.repeat(64))).status, 403, 'only with the Mac\'s own key');
    assert.equal((await mac('override', { ...use, used_at: 'now' })).status, 400);
    assert.equal((await mac('override', use)).status, 200);
    assert.equal(unlocked.length, 1);
    assert.deepEqual(await logged(use.id), { staff_id: people.teacher.id, student_id: people.kid.id, screen: 'lock', ok: true });
    assert.equal((await mac('override', use)).status, 200);
    assert.equal(unlocked.length, 1, 'sent twice counts once');

    // A student can see the fingerprint, but can't sign with it.
    const forged = await type(code, 'lock');
    forged.proof = codes.sign(codes.fingerprint(await codes.slowHash(code, salt), SERIAL), { id: forged.id, serial: SERIAL, screen: 'lock', usedAt: forged.used_at });
    await mac('override', forged);
    assert.equal((await logged(forged.id)).staff_id, null);
    assert.equal(unlocked.length, 1);

    const wrong = { id: crypto.randomUUID(), screen: 'setup', used_at: 1, ok: false };
    await mac('override', wrong);
    assert.deepEqual(await logged(wrong.id), { staff_id: null, student_id: people.kid.id, screen: 'setup', ok: false });

    // Used offline ten minutes ago, and a teacher has locked the student since.
    await lock();
    const late = await type(code, 'lock', { secondsAgo: 600 });
    await mac('override', late);
    assert.equal((await logged(late.id)).staff_id, people.teacher.id);
    assert.equal(unlocked.length, 1, 'a newer lock stays');

    const { body: log } = await call('boss', 'GET', '/staff-codes/log');
    const row = log.find(l => l.id === use.id);
    assert.deepEqual([row.staff, row.student, row.screen, row.ok], ['teacher', 'kid', 'lock', true]);
  } finally { events.off('teacher:unlock_request', listen); }
});

test('replacing, turning off, and leaving', options, async () => {
  const { body: { code: old } } = await call('teacher', 'GET', '/staff-codes/mine');
  assert.equal((await call('teacher', 'POST', `/staff-codes/${people.teacher.id}/replace`)).status, 403);
  assert.deepEqual((await call('boss', 'POST', `/staff-codes/${people.teacher.id}/replace`)).body, { ok: true });
  const { body: { code } } = await call('teacher', 'GET', '/staff-codes/mine');
  assert.notEqual(code, old);
  assert.equal((await worksOn(old)).lock, false);
  const late = await type(old, 'lock', { secondsAgo: 900 });
  await mac('override', late);
  assert.equal((await logged(late.id)).staff_id, people.teacher.id, 'an old use still shows who it was');

  assert.equal((await call('boss', 'PATCH', `/staff-codes/${people.teacher.id}`, { is_on: false })).status, 200);
  assert.equal((await worksOn(code)).lock, false);
  assert.deepEqual([(await call('teacher', 'GET', '/staff-codes/mine')).body.code, (await call('teacher', 'POST', '/staff-codes/mine')).status], [null, 403]);
  await call('boss', 'PATCH', `/staff-codes/${people.teacher.id}`, { is_on: true });
  assert.equal((await worksOn(code)).lock, true);

  await pool.query('UPDATE users SET is_active = false WHERE id = $1', [people.teacher.id]);
  assert.equal((await worksOn(code)).lock, false, 'ends with the account');
  assert.equal((await call('boss', 'POST', `/staff-codes/${people.clerk.id}/replace`)).status, 404);
});
