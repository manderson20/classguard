// The Windows and Linux app, through the real API and database. Skipped
// without DATABASE_URL.
const { test, before, after } = require('node:test');
const assert  = require('node:assert/strict');
const crypto = require('node:crypto');
const { lockMacAppConfig, unlockMacAppConfig } = require('./helpers/macAppConfig');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { pool } = require('../src/db');
const pcApp = require('../src/services/pcApp');
const staffCodes = require('../src/services/staffCodes');
const { idsFor, mainId } = require('../src/services/appFamilies');

const tag    = `P${Date.now()}`;
const KEY    = 'e'.repeat(64);
const people = {};
let base, server, enrollment, classId, before0;

async function call(who, method, path, body) {
  const p = people[who];
  const token = require('jsonwebtoken').sign({ userId: p.id, email: p.email, role: p.role }, require('../src/config').jwt.secret);
  const res = await fetch(base + path, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function pc(path, name, body = {}, key = KEY) {
  const res = await fetch(`${base}/pc-app/${path}`, {
    method: 'POST', headers: { 'X-ClassGuard-Key': enrollment, 'content-type': 'application/json', 'X-ClassGuard-Device-Key': key },
    body: JSON.stringify({ serial_number: `${tag}-${name}`, ...body }),
  });
  return { status: res.status, body: await res.json() };
}
const checkIn = (name, body, key) => pc('check-in', name, { system: 'windows', app_version: '0.1.0', ...body }, key);
const signIn = (name, who, more) => checkIn(name, { console_user: `SCHOOL\\${who}`, email: people[who].email, ...more });
const live = async (name) => (await pc('live', name, { rev: '', console_user: (await row(name)).console_user })).body;
const row = async (name) => (await pool.query('SELECT * FROM mac_app_devices WHERE serial_number = $1', [`${tag}-${name}`])).rows[0];
// The server answers a lock or an unlock before it is saved, and computers hear of
// it by waiting. So the tests wait too.
async function untilLocked(locked) {
  for (let i = 0; i < 100; i++) {
    const { rowCount } = await pool.query('SELECT 1 FROM mac_screen_locks WHERE student_id = $1', [people.kid.id]);
    if (!!rowCount === locked) return;
    await new Promise(done => setTimeout(done, 20));
  }
  assert.fail(locked ? 'never locked' : 'never unlocked');
}
async function lockKid() {
  assert.equal((await call('teacher', 'POST', '/extension/lock-request', { student_id: people.kid.id })).status, 200);
  await untilLocked(true);
}
function batch(id) {
  const end = Math.floor(Date.now() / 1000) - 60, start = end - 300;
  const day = new Date(start * 1000).toISOString().slice(0, 10);
  return {
    batch: id, entries: [{ day, id: 'winword.exe', name: 'Microsoft Word', seconds: 300, background_seconds: 0 }],
    sessions: [{ day, id: 'winword.exe', start, end }], active: [{ day, id: '', start, end }],
  };
}

before(async () => {
  if (!HAS_DB) return;
  const express = require('express');
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.use('/pc-app', require('../src/routes/pcApp'));
  app.use('/mac-app', require('../src/routes/macApp'));
  app.use('/mac-control', require('../src/routes/macControl'));
  app.use('/extension', require('../src/routes/extension'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  await lockMacAppConfig(pool);
  ({ rows: [before0] } = await pool.query('SELECT p.*, m.app_use_mode FROM pc_app_config p, mac_app_config m'));
  enrollment = before0.enrollment_key;
  await pool.query("UPDATE mac_app_config SET app_use_mode = 'always'");
  await pool.query('UPDATE pc_app_config SET chrome_only = false, match_names = false');
  for (const [name, role] of [['boss', 'superadmin'], ['teacher', 'teacher'], ['kid', 'student'], ['kid2', 'student']]) {
    ({ rows: [people[name]] } = await pool.query(
      'INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id, email, role', [`${tag}${name}@example.test`.toLowerCase(), `${tag} ${name}`, role]));
  }
  ({ rows: [{ id: classId }] } = await pool.query(
    'INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [tag, people.teacher.id]));
  await pool.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [classId, people.kid.id]);
});

after(async () => {
  if (!HAS_DB) return;
  server.closeAllConnections();
  server.close();
  const ids = Object.values(people).map(p => p.id);
  await pool.query('UPDATE pc_app_config SET chrome_only = $1, match_names = $2', [before0.chrome_only, before0.match_names]);
  await pool.query('UPDATE mac_app_config SET app_use_mode = $1', [before0.app_use_mode]);
  await unlockMacAppConfig();
  await pool.query('DELETE FROM mac_screen_locks WHERE student_id = ANY($1)', [ids]);
  for (const table of ['app_use', 'staff_override_log', 'mac_app_devices', 'integration_devices']) {
    await pool.query(`DELETE FROM ${table} WHERE serial_number LIKE $1`, [`${tag}%`]);
  }
  await pool.query('DELETE FROM teacher_actions WHERE teacher_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM staff_override_codes WHERE user_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM classes WHERE id = $1', [classId]);
  await pool.query('DELETE FROM audit_log WHERE actor_id = ANY($1) OR target_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
});

test('the same app has one ID for a mixed class, and its own on each system', () => {
  assert.deepEqual(idsFor('com.microsoft.Word', 'windows'), ['com.microsoft.Word', 'winword.exe']);
  assert.deepEqual(idsFor('WINWORD.EXE', 'mac'), ['WINWORD.EXE', 'com.microsoft.Word']);
  assert.deepEqual(idsFor('solitaire.exe', 'mac'), ['solitaire.exe']);
  assert.equal(mainId('discord.exe'), mainId('com.hnc.Discord'));
});

test('a wrong key, a missing device key and another system are refused', options, async () => {
  const wrong = await fetch(`${base}/pc-app/check-in`, { method: 'POST', headers: { 'X-ClassGuard-Key': 'nope' } });
  assert.equal(wrong.status, 401);
  assert.equal((await checkIn('BAD', {}, 'short')).status, 400);
  assert.equal((await checkIn('BAD', { system: 'mac' })).status, 400);
  assert.equal((await pc('live', 'NEVERSEEN')).status, 403);
  assert.equal(await row('BAD'), undefined);
});

test('only the PC with its own key can report as that PC, until an administrator allows a new one', options, async () => {
  assert.ok((await checkIn('KEY', {})).body.staff_codes);
  const thief = await checkIn('KEY', { computer_name: 'Thief' }, 'f'.repeat(64));
  assert.equal(thief.body.staff_codes, null);
  assert.equal((await row('KEY')).computer_name, null);
  assert.ok((await row('KEY')).key_conflict_at);
  assert.equal((await call('boss', 'POST', `/pc-app/devices/${tag}-KEY/reset-key`)).status, 200);
  assert.ok((await checkIn('KEY', { computer_name: 'Wiped' }, 'f'.repeat(64))).body.staff_codes);
  assert.equal((await row('KEY')).computer_name, 'Wiped');
});

test('a PC and a Mac with the same serial number stay apart', options, async () => {
  const { rows: [{ enrollment_key: macKey }] } = await pool.query('SELECT enrollment_key FROM mac_app_config');
  const mac = (path) => fetch(`${base}/mac-app/${path}`, {
    method: 'POST', headers: { 'X-ClassGuard-Key': macKey, 'X-ClassGuard-Device-Key': KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ serial_number: `${tag}-SAME`, computer_name: 'Mac' }),
  });
  await checkIn('SAME', { computer_name: 'PC' });
  assert.equal((await (await mac('check-in')).json()).staff_codes, null);
  assert.equal((await mac('live')).status, 403);
  assert.equal((await row('SAME')).computer_name, 'PC');
  const serials = async (path) => (await call('boss', 'GET', path)).body.map(d => d.serial_number);
  assert.ok((await serials('/pc-app/devices')).includes(`${tag}-SAME`));
  assert.ok(!(await serials('/mac-app/devices')).includes(`${tag}-SAME`));
  await call('boss', 'DELETE', `/mac-app/devices/${tag}-SAME`);
  assert.ok(await row('SAME'));
});

test('a lock and an app block reach the student who is signed in, and nobody else', options, async () => {
  await signIn('SHARED', 'kid');
  assert.equal((await live('SHARED')).lock, null);
  await lockKid();
  await call('teacher', 'POST', `/mac-control/${classId}/blocks`, { app_id: 'com.hnc.Discord', app_name: 'Discord', minutes: 30 });
  const on = await live('SHARED');
  assert.equal(on.lock.by, `${tag} teacher`);
  assert.deepEqual(on.blocked_apps.map(a => a.id).sort(), ['com.hnc.Discord', 'discord.exe']);

  // The next student on the same PC isn't locked, and neither is a teacher.
  assert.equal((await pc('live', 'SHARED', { rev: '', console_user: 'SCHOOL\\kid2' })).status, 412, 'not before it checked in');
  for (const who of ['kid2', 'teacher']) {
    await signIn('SHARED', who);
    const { lock, blocked_apps } = await live('SHARED');
    assert.deepEqual({ lock, blocked_apps }, { lock: null, blocked_apps: [] });
  }
});

test('a student at a PC without Chrome open is online on the class page', options, async () => {
  const { snapshot } = require('../src/services/liveClass');
  await signIn('ONLINE', 'kid');
  await live('ONLINE');
  const { students } = await snapshot(classId);
  assert.equal(students[people.kid.id].online, true);
  assert.equal(students[people.kid.id].page, null);
});

test('someone who surely isn\'t the student a PC is assigned to is never locked', options, async () => {
  await pool.query(
    `INSERT INTO integration_devices (source, external_id, serial_number, assigned_email) VALUES ('snipeit', $1, $1, $2)`, [`${tag}-OWN`, people.kid.email]);
  const locked = async (body) => { await checkIn('OWN', body); return !!(await live('OWN')).lock; };
  assert.equal(await locked({ console_user: 'student' }), true);
  assert.equal(await locked({ console_user: 'admin', administrator: true }), false);
  assert.equal(await locked({ console_user: 'x', email: 'someone@elsewhere.test' }), false);
  assert.equal(await locked({ console_user: 'student' }), true);
  assert.equal((await call('boss', 'PATCH', `/pc-app/devices/${tag}-OWN`, { never_cover: true })).status, 200);
  assert.equal(!!(await live('OWN')).lock, false);
});

test('a sign-in name counts only when the school wants it', options, async () => {
  const name = people.kid.email.split('@')[0];
  await checkIn('NAME', { console_user: `SCHOOL\\${name}` });
  assert.equal((await row('NAME')).signed_in_user_id, null);
  assert.equal((await call('boss', 'PUT', '/pc-app', { match_names: true })).status, 200);
  await checkIn('NAME', { console_user: `SCHOOL\\${name}` });
  assert.equal((await row('NAME')).signed_in_user_id, people.kid.id);
  await checkIn('NAME', { console_user: 'x', email: `${name}@school.local` });
  assert.equal((await row('NAME')).signed_in_user_id, people.kid.id);
  await call('boss', 'PUT', '/pc-app', { match_names: false });
});

test('"Chrome only" has its own switch for PCs', options, async () => {
  await signIn('CHROME', 'kid2');
  assert.equal((await live('CHROME')).chrome_only, false);
  await call('boss', 'PUT', '/pc-app', { chrome_only: true });
  assert.equal((await live('CHROME')).chrome_only, true);
  await call('boss', 'PUT', '/pc-app', { chrome_only: false });
});

test('app use goes to whoever it is about, and staff are not recorded', options, async () => {
  const uses = async () => (await pool.query(
    'SELECT user_id, seconds, device_type FROM app_use WHERE serial_number = $1', [`${tag}-USE`])).rows;
  const first = await signIn('USE', 'kid', { app_use_user: 'SCHOOL\\kid', app_use: batch('b1') });
  assert.equal(first.body.record_app_use, true);
  assert.equal(first.body.app_use_received, 'b1');
  assert.deepEqual(await uses(), [{ user_id: people.kid.id, seconds: 300, device_type: 'windows' }]);

  // A teacher is signed in now, and the PC still has something from the student.
  const later = await signIn('USE', 'teacher', { app_use_user: 'SCHOOL\\kid2', app_use_email: people.kid2.email, app_use: batch('b2') });
  assert.equal(later.body.record_app_use, false);
  assert.equal(later.body.app_use_received, 'b2');
  await signIn('USE', 'teacher', { app_use_user: 'SCHOOL\\teacher', app_use: batch('b3') });
  assert.deepEqual((await uses()).map(u => u.user_id).sort(), [people.kid.id, people.kid2.id].sort());
  const { rows } = await pool.query('SELECT source, device_type FROM screen_time_intervals WHERE serial_number = $1', [`${tag}-USE`]);
  assert.deepEqual(rows, Array(2).fill({ source: 'windows', device_type: 'windows' }));
  assert.equal((await checkIn('USE', { console_user: 'guest' })).body.record_app_use, false);
});

test('an override code typed on a PC is checked, logged and unlocks', options, async () => {
  await staffCodes.replace(people.teacher.id, people.boss.id);
  const { code } = await staffCodes.mine(people.teacher.id);
  const { body } = await signIn('CODE', 'kid');
  const serial = `${tag}-CODE`;
  const hash = await staffCodes.slowHash(code, body.staff_codes.salt);
  assert.ok(body.staff_codes.lock.includes(staffCodes.fingerprint(hash, serial)));
  await lockKid();
  const { lock } = await live('CODE');
  const report = { id: crypto.randomUUID(), serial, screen: 'lock', usedAt: Math.floor(Date.now() / 1000) };
  const sent = await pc('override', 'CODE', {
    id: report.id, screen: 'lock', lock_id: lock.id, used_at: report.usedAt, ok: true, proof: staffCodes.sign(hash, report),
  });
  assert.equal(sent.status, 200);
  await new Promise(resolve => { setTimeout(resolve, 300); });
  await untilLocked(false);
  assert.equal((await live('CODE')).lock, null);
  const { rows: [logged] } = await pool.query('SELECT system, staff_id, ok FROM staff_override_log WHERE id = $1', [report.id]);
  assert.deepEqual(logged, { system: 'win', staff_id: people.teacher.id, ok: true });

  // A wrong code from earlier, reported when the next student is signed in.
  await signIn('CODE', 'kid2');
  const late = { id: crypto.randomUUID(), screen: 'lock', lock_id: '1', used_at: report.usedAt, ok: false };
  await pc('override', 'CODE', { ...late, console_user: 'SCHOOL\\kid', email: people.kid.email });
  const { rows: [about] } = await pool.query('SELECT student_id FROM staff_override_log WHERE id = $1', [late.id]);
  assert.equal(about.student_id, people.kid.id);
});

test('permissions: a teacher gets nothing, and the public gets no key', options, async () => {
  for (const [method, path] of [['GET', '/pc-app'], ['PUT', '/pc-app'], ['GET', '/pc-app/devices'], ['GET', '/pc-app/installer/windows'],
    ['POST', '/pc-app/devices/update'], ['DELETE', `/pc-app/devices/${tag}-SHARED`]]) {
    assert.equal((await call('teacher', method, path, method === 'GET' ? undefined : {})).status, 403, `${method} ${path}`);
  }
  assert.ok(!JSON.stringify((await call('boss', 'GET', '/pc-app')).body).includes(enrollment));
});

test('the installers carry the school\'s settings', { skip: !pcApp.release && 'no built app' }, () => {
  const config = { server_url: 'https://classguard.example.org', enrollment_key: 'a'.repeat(64) };
  const exe = pcApp.installers.windows(config).content;
  const mark = 'CLASSGUARD-SETTINGS';
  assert.equal(exe.subarray(-mark.length).toString(), mark);
  const size = exe.readUInt32LE(exe.length - mark.length - 4);
  assert.deepEqual(JSON.parse(exe.subarray(-mark.length - 4 - size, -mark.length - 4)), config);
  const script = pcApp.installers.linux(config).content;
  require('node:child_process').execFileSync('sh', ['-n'], { input: script });
  assert.ok(script.includes(pcApp.release.files['linux-amd64'].sha256));
});

test('the built-in programs match their release file', { skip: !pcApp.release && 'no built app' }, () => {
  for (const platform of Object.keys(pcApp.PLATFORMS)) {
    const sum = require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(pcApp.filePath(platform))).digest('hex');
    assert.equal(pcApp.release.files[platform].sha256, sum, platform);
  }
});
