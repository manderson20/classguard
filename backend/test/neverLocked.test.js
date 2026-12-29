// Staff, and Google OUs set to never lock, can't be locked out, through the real API and database. Skipped
// without DATABASE_URL.
const { test, before, after } = require('node:test');
const assert  = require('node:assert/strict');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

const tag    = `S${Date.now()}`;
const people = {};
let base, server, pool, savedConfig;

let settingsLock;
async function call(method, path, body, headers = {}) {
  const jwt = require('jsonwebtoken');
  const { id, email, role } = people.boss;
  const token = jwt.sign({ userId: id, email, role }, require('../src/config').jwt.secret);
  const res = await fetch(base + path, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const checkIn = async (serial) =>
  (await call('POST', '/mac-app/check-in', { serial_number: serial }, { 'X-ClassGuard-Key': savedConfig.enrollment_key })).body;
const assign = (source, serial, who) => pool.query(
  `INSERT INTO integration_devices (source, external_id, serial_number, assigned_email) VALUES ($1, $2, $3, $4)`,
  [source, `${tag}-${source}-${serial}`, serial.toLowerCase(), people[who].email.toUpperCase()]
);

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  const express = require('express');
  const app = express();
  app.use(express.json());
  for (const [path, file] of [['mac-app', 'macApp'], ['penalty-box', 'penaltyBox'], ['lockdown', 'lockdown'], ['extension', 'extension']]) {
    app.use(`/${path}`, require(`../src/routes/${file}`));
  }
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const [name, role] of [['boss', 'superadmin'], ['teacher', 'teacher'], ['student', 'student']]) {
    const { rows: [row] } = await pool.query(
      'INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id, email, role',
      [`${name}.${tag}@example.test`.toLowerCase(), name, role]
    );
    people[name] = row;
  }
  // The Mac app settings are one shared row, and test files run side by side.
  // Hold it until this file is done, or the other one changes it midway.
  settingsLock = await pool.connect();
  await settingsLock.query(`SELECT pg_advisory_lock(hashtext('test:mac_app_config'))`);
  ({ rows: [savedConfig] } = await pool.query('SELECT * FROM mac_app_config'));
  await pool.query(`UPDATE mac_app_config SET gate_enabled = true, gate_location = true, unlock_code_hash = 'x'`);
});

after(async () => {
  if (!HAS_DB) return;
  const { gate_enabled, gate_location, unlock_code_hash } = savedConfig;
  await pool.query('UPDATE mac_app_config SET gate_enabled = $1, gate_location = $2, unlock_code_hash = $3', [gate_enabled, gate_location, unlock_code_hash]);
  await settingsLock.query(`SELECT pg_advisory_unlock(hashtext('test:mac_app_config'))`);
  settingsLock.release();
  await pool.query('DELETE FROM mac_app_devices WHERE serial_number LIKE $1', [`${tag}%`]);
  await pool.query('DELETE FROM integration_devices WHERE external_id LIKE $1', [`${tag}%`]);
  await pool.query('UPDATE users SET is_active = false WHERE id = ANY($1)', [Object.values(people).map(p => p.id)]);
  server.close();
});

test('the setup screen skips Macs assigned to staff', options, async () => {
  await assign('mosyle', `${tag}-BOSS`, 'boss');
  await assign('mosyle', `${tag}-KID`, 'student');
  await assign('mosyle', `${tag}-MIXED`, 'student');
  await assign('snipeit', `${tag}-MIXED`, 'teacher');
  const gates = async (serial) => { const s = await checkIn(serial); return [s.gate_enabled, s.gate_location]; };
  assert.deepEqual(await gates(`${tag}-BOSS`), [false, false]);
  assert.deepEqual(await gates(`${tag}-KID`), [true, true]);
  assert.deepEqual(await gates(`${tag}-MIXED`), [true, true], 'a student wins when two systems disagree');
  assert.deepEqual(await gates(`${tag}-NOBODY`), [true, true]);

  const { body: devices } = await call('GET', '/mac-app/devices');
  assert.equal(devices.find(d => d.serial_number === `${tag}-BOSS`).never_locked, true);
  assert.equal(devices.find(d => d.serial_number === `${tag}-KID`).never_locked, false);
});

test('any Mac can be marked never cover', options, async () => {
  const serial = `${tag}-SPARE`;
  assert.equal((await checkIn(serial)).gate_enabled, true);
  assert.equal((await call('PATCH', `/mac-app/devices/${serial}`, { never_cover: true })).status, 200);
  assert.equal((await checkIn(serial)).gate_enabled, false);
  await call('PATCH', `/mac-app/devices/${serial}`, { never_cover: false });
  assert.equal((await checkIn(serial)).gate_enabled, true);
  assert.equal((await call('PATCH', `/mac-app/devices/${serial}`, { never_cover: 'yes' })).status, 400);
  assert.equal((await call('PATCH', `/mac-app/devices/${tag}-GONE`, { never_cover: true })).status, 404);
});

test('locks and restrictions refuse staff, also in a group', options, async () => {
  const target_url = 'https://example.test/quiz';
  for (const who of ['boss', 'teacher']) {
    const { id } = people[who];
    assert.equal((await call('POST', '/extension/lock-request', { student_id: id })).status, 400);
    assert.equal((await call('POST', '/penalty-box', { student_id: id })).status, 400);
    assert.equal((await call('POST', '/lockdown', { student_ids: [people.student.id, id], target_url })).status, 400);
  }
  const { rows } = await pool.query(`SELECT 1 FROM lockdown_sessions WHERE student_id = $1`, [people.student.id]);
  assert.equal(rows.length, 0, 'nothing is started for the rest of the group');

  const { id } = people.student;
  assert.equal((await call('POST', '/extension/lock-request', { student_id: id })).status, 200);
  assert.equal((await call('POST', '/penalty-box', { student_id: id })).status, 201);
  assert.equal((await call('POST', '/lockdown', { student_ids: [id], target_url })).status, 201);
});

test('a Google OU can be set to never lock, and the most specific OU decides', options, async () => {
  // Test files run side by side, and accountTypes.test.js changes this setting too.
  const turn = await pool.connect();
  await turn.query(`SELECT pg_advisory_lock(hashtext('test:google_ou_role_rules'))`);
  const { rows: [before] } = await pool.query(`SELECT value FROM settings WHERE key = 'google_ou_role_rules'`);
  const { id } = people.student;
  const lock = async (ou) => {
    await pool.query('UPDATE users SET google_ou = $1 WHERE id = $2', [ou, id]);
    return (await call('POST', '/extension/lock-request', { student_id: id })).status;
  };
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('google_ou_role_rules', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify([
      { ouPrefix: '/Employees', role: 'student', canLock: false },
      { ouPrefix: '/Employees/Interns', role: 'student', canLock: true },
      { ouPrefix: '/Students', role: 'student' },
    ])]
  );
  try {
    assert.equal(await lock('/Employees/Office'), 400);
    assert.equal((await checkIn(`${tag}-KID`)).gate_enabled, false, 'the Mac setup screen follows the OU too');
    assert.equal(await lock('/Employees'), 400);
    assert.equal(await lock('/Employees/Interns'), 200);
    assert.equal(await lock('/EmployeesOld'), 200, 'only whole OU names match');
    assert.equal(await lock('/Students/HS'), 200);
    assert.equal(await lock(null), 200);
    assert.equal((await checkIn(`${tag}-KID`)).gate_enabled, true);
  } finally {
    if (before) await pool.query(`UPDATE settings SET value = $1 WHERE key = 'google_ou_role_rules'`, [before.value]);
    else await pool.query(`DELETE FROM settings WHERE key = 'google_ou_role_rules'`);
    await turn.query('SELECT pg_advisory_unlock_all()');
    turn.release();
  }
});
