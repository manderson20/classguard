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
async function type(code, screen, { secondsAgo = 0, id = crypto.randomUUID(), lockId } = {}) {
  const hash = await codes.slowHash(code, salt);
  const usedAt = Math.floor(Date.now() / 1000) - secondsAgo;
  return { id, screen, lock_id: lockId, used_at: usedAt, ok: true, proof: codes.sign(hash, { id, serial: SERIAL, screen, usedAt }) };
}
const worksOn = async (code) => {
  const { staff_codes: given } = (await mac('check-in')).body;
  const print = codes.fingerprint(await codes.slowHash(code, given.salt), SERIAL);
  return { lock: given.lock.includes(print), setup: given.setup.includes(print) };
};
const history = async (filters = '') => {
  await require('../src/services/lockHistory').settled();
  return (await call('boss', 'GET', `/lock-history?student_id=${people.kid.id}${filters}`)).body.entries;
};
const logged = async (id) => (await pool.query('SELECT staff_id, student_id, screen, ok FROM staff_override_log WHERE id = $1', [id])).rows[0];
// Locks the student and returns the lock as their Mac gets it.
const lock = async () => {
  assert.equal((await call('boss', 'POST', '/extension/lock-request', { student_id: people.kid.id })).status, 200);
  for (let i = 0; i < 100; i++) {
    const { lock: now } = (await mac('live', { rev: null })).body;
    if (now && now.id !== lock.last) { lock.last = now.id; return now; }
    await new Promise(done => setTimeout(done, 20));
  }
  throw new Error('the lock did not arrive');
};

before(async () => {
  if (!HAS_DB) return;
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/mac-app', require('../src/routes/macApp'));
  app.use('/extension', require('../src/routes/extension'));
  app.use('/lock-history', require('../src/routes/lockHistory'));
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
  await pool.query('DELETE FROM staff_override_log WHERE serial_number = $1', [SERIAL]);
  await pool.query('DELETE FROM staff_override_log WHERE student_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM screen_lock_history WHERE student_id = ANY($1)', [ids]);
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
  assert.equal((await call('teacher', 'GET', '/lock-history')).status, 403);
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
    const first = await lock();
    assert.equal(first.by, 'boss', 'the student sees who locked it');
    const use = await type(code, 'lock', { lockId: first.id });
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

    // A code ends one lock: a teacher has locked the student again since.
    const second = await lock();
    await lock();
    const late = await type(code, 'lock', { lockId: second.id });
    await mac('override', late);
    assert.equal((await logged(late.id)).staff_id, people.teacher.id);
    assert.equal(unlocked.length, 1, 'a newer lock stays');

    const entries = await history();
    const row = entries.find(l => l.id === use.id);
    assert.deepEqual([row.kind, row.staff, row.student, row.screen, row.ok], ['code', 'teacher', 'kid', 'lock', true]);
    const locks = entries.filter(l => l.kind === 'lock').reverse();
    assert.deepEqual(locks.map(l => [l.staff, l.ended_how, l.ended_by]),
      [['boss', 'override', 'teacher'], ['boss', 'again', 'boss'], ['boss', null, null]]);
    assert.deepEqual(locks[1].devices.map(d => [d.place, d.system, d.serial]), [['mac_app', 'mac', SERIAL]]);
  } finally { events.off('teacher:unlock_request', listen); }
});

test('the same code works on the lock screen in Chrome, checked by the server', options, async () => {
  const { body: { code } } = await call('teacher', 'GET', '/staff-codes/mine');
  const unlocked = [];
  const listen = ({ studentId }) => { if (studentId === people.kid.id) unlocked.push(studentId); };
  events.on('teacher:unlock_request', listen);
  try {
    assert.equal((await call('kid', 'POST', '/extension/override', { code: 'aaa-aaa-aaa', os: 'cros' })).status, 403);
    assert.equal((await call('kid', 'POST', '/extension/override', { os: 'cros' })).status, 400);
    assert.equal((await call('teacher', 'POST', '/extension/override', { code, os: 'cros' })).status, 400, 'only on a student\'s device');
    assert.equal(unlocked.length, 0);
    for (let i = 0; i < 2; i++) assert.equal((await call('kid', 'POST', '/extension/override', { code: code.toUpperCase(), os: 'win' })).status, 200);
    assert.equal(unlocked.length, 2, 'the same code again for the next lock');

    const mine = (await history()).filter(l => l.kind === 'code' && l.devices[0].place === 'chrome');
    assert.deepEqual(mine.map(l => [l.devices[0].system, l.staff, l.ok]), [['win', 'teacher', true], ['win', 'teacher', true], ['cros', null, false]]);

    for (let i = 0; i < 4; i++) await call('kid', 'POST', '/extension/override', { code: 'wrong', os: 'cros' });
    assert.equal((await call('kid', 'POST', '/extension/override', { code, os: 'cros' })).status, 429, 'guessing takes long');
  } finally { events.off('teacher:unlock_request', listen); }
});

test('the history says who, which class, what message and how it ended', options, async () => {
  const { rows: [{ id: classId }] } = await pool.query('INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [`${tag} =Math`, people.teacher.id]);
  await pool.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [classId, people.kid.id]);
  const since = `&from=${new Date().toISOString()}`;
  const viewing = { impersonatedBy: { id: people.boss.id } };
  const body = { student_id: people.kid.id, class_id: classId, message: '=Eyes up' };
  assert.equal((await call('teacher', 'POST', '/extension/lock-request', body, viewing)).status, 200);
  await call('other', 'POST', '/extension/unlock-request', { student_id: people.kid.id }); // not their student
  await call('boss', 'POST', '/extension/unlock-request', { student_id: people.kid.id });
  await call('boss', 'POST', '/extension/unlock-request', { student_id: people.kid.id });
  // ClassPulse sends its lock again to a student who comes back.
  for (let i = 0; i < 2; i++) events.emit('teacher:lock_request', { studentId: people.kid.id, message: 'x', staffId: people.other.id, allowPulse: true });
  events.emit('teacher:unlock_request', { studentId: people.kid.id, how: 'class_ended' });
  events.emit('teacher:lock_request', { studentId: people.clerk.id, staffId: people.boss.id });

  const entries = await history(since);
  assert.deepEqual(entries.map(e => [e.staff, e.admin, e.class_name, e.message, e.ended_how, e.ended_by]), [
    ['other', null, null, 'x', 'class_ended', null],
    ['teacher', 'boss', `${tag} =Math`, '=Eyes up', 'teacher', 'boss'],
  ]);
  assert.equal((await history(`${since}&staff=other`)).length, 1);
  assert.equal((await history(`${since}&staff=boss`)).length, 1, 'also finds who unlocked');
  assert.equal((await history(`${since}&student=%25`)).length, 0);
  assert.equal((await call('boss', 'GET', '/lock-history?student_id=x')).status, 400);
  const { rows } = await pool.query('SELECT 1 FROM screen_lock_history WHERE student_id = $1', [people.clerk.id]);
  assert.equal(rows.length, 0, 'staff are never locked');

  const jwt = require('jsonwebtoken').sign({ userId: people.boss.id, role: 'superadmin' }, require('../src/config').jwt.secret);
  const csv = await (await fetch(`${base}/lock-history/export.csv?student_id=${people.kid.id}${since}`, { headers: { authorization: `Bearer ${jwt}` } })).text();
  assert.match(csv, /"Screen locked","kid","teacher \(boss viewing as them\)",.*"'=Eyes up"/);
  for (const method of ['POST', 'PATCH', 'DELETE']) assert.equal((await call('boss', method, `/lock-history/${entries[0].id}`)).status, 404);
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
