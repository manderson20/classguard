// App use, uptime and the key each Mac makes for itself, through the real API
// and database. The database tests are skipped without DATABASE_URL.
const { test, before, after } = require('node:test');
const assert  = require('node:assert/strict');
const { lockMacAppConfig, unlockMacAppConfig } = require('./helpers/macAppConfig');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { parseBatch, hashDeviceKey, joinSessions, prune } = require('../src/services/macAppUse');
const { pool } = require('../src/db');

const tag    = `U${Date.now()}`;
const KEY    = 'a'.repeat(64);
const OTHER  = 'b'.repeat(64);
const today  = new Date().toISOString().slice(0, 10);
const people = {};
let base, server, config, classId, schoolId, batches = 0;

test('only believable app use is accepted', () => {
  const good = { day: today, id: 'com.example.game', name: 'Game', seconds: 60 };
  const old  = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
  assert.deepEqual(parseBatch({ batch: 'x', entries: [good, { ...good, seconds: 5 }] }).entries, [{ ...good, seconds: 65, background: 0 }]);
  const bad = [null, 'x', { ...good, day: old }, { ...good, day: '2999-01-01' }, { ...good, day: '2026-02-31' }, { ...good, id: '' },
    { ...good, seconds: 0 }, { ...good, background_seconds: -1 }, { ...good, seconds: 1.5 }, { ...good, seconds: 90_000 }, { ...good, seconds: '60' }];
  assert.deepEqual(parseBatch({ batch: 'x', entries: bad }), { batch: 'x', entries: [], sessions: [], active: [] });
  for (const value of [null, {}, { batch: 'x' }, { entries: [] }]) assert.equal(parseBatch(value), null);
  assert.equal(parseBatch({ batch: 'x', entries: [{ ...good, seconds: 0, background_seconds: 5 }] }).entries.length, 1, 'only in the background');
  const now = Math.floor(Date.now() / 1000);
  const session = { day: today, id: 'a', start: now - 60, end: now };
  const wrong = [null, { ...session, end: now - 60 }, { ...session, end: now + 600 }, { ...session, start: now - 9000 },
    { ...session, start: '1' }, { ...session, start: 0, end: 60 }, { ...session, day: '2999-01-01' }, { ...session, id: '' }];
  assert.deepEqual(parseBatch({ batch: 'x', entries: [], sessions: [session, ...wrong] }).sessions, [session]);
  assert.equal(hashDeviceKey('short'), null);
  assert.equal(hashDeviceKey(KEY).length, 64);
});

async function call(who, method, path, body) {
  const jwt = require('jsonwebtoken');
  const p = people[who];
  const token = jwt.sign({ userId: p.id, email: p.email, role: p.role }, require('../src/config').jwt.secret);
  const res = await fetch(base + path, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function checkIn(name, key, extra = {}) {
  const res = await fetch(`${base}/mac-app/check-in`, {
    method: 'POST',
    headers: { 'X-ClassGuard-Key': config.enrollment_key, 'content-type': 'application/json', ...(key && { 'X-ClassGuard-Device-Key': key }) },
    body: JSON.stringify({ serial_number: `${tag}-${name}`, console_user: 'kid', ...extra }),
  });
  assert.equal(res.status, 200);
  return res.json();
}
const used = (seconds, id = 'com.example.game', batch = `${tag}-${++batches}`) =>
  ({ app_use: { batch, entries: [{ day: today, id, name: id.split('.').pop(), seconds }] } });
const stored = async (name) => (await pool.query(
  'SELECT app_id, seconds, user_id FROM app_use WHERE serial_number = $1 ORDER BY app_id', [`${tag}-${name}`])).rows;
const mac = async (name) => (await call('boss', 'GET', '/mac-app/devices')).body.find(d => d.serial_number === `${tag}-${name}`);
const report = (who, extra = '') => call(who, 'GET', `/mac-app-use/summary?from=${today}&to=${today}${extra}`);

before(async () => {
  if (!HAS_DB) return;
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/mac-app', require('../src/routes/macApp'));
  app.use('/settings', require('../src/routes/settings'));
  app.use('/mac-app-use', require('../src/routes/macAppUse'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  await lockMacAppConfig(pool);
  ({ rows: [config] } = await pool.query('SELECT * FROM mac_app_config'));
  await pool.query(`UPDATE mac_app_config SET app_use_mode = 'always'`);
  for (const [name, role] of [['boss', 'superadmin'], ['teacher', 'teacher'], ['helper', 'staff'], ['kid', 'student'], ['other', 'student']]) {
    ({ rows: [people[name]] } = await pool.query(
      'INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id, email, role',
      [`${name}.${tag}@example.test`.toLowerCase(), `${name} Test`, role]));
  }
  for (const [serial, who] of [['KID', 'kid'], ['OTHER', 'other'], ['STAFF', 'teacher']]) {
    await pool.query(`INSERT INTO integration_devices (source, external_id, serial_number, assigned_email) VALUES ('mosyle', $1, $1, $2)`,
      [`${tag}-${serial}`, people[who].email]);
  }
  ({ rows: [{ id: classId }] } = await pool.query('INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [tag, people.teacher.id]));
  await pool.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [classId, people.kid.id]);
  ({ rows: [{ id: schoolId }] } = await pool.query('INSERT INTO schools (name) VALUES ($1) RETURNING id', [tag]));
  await pool.query(`INSERT INTO user_schools (user_id, school_id, source) VALUES ($1, $2, 'manual')`, [people.other.id, schoolId]);
});

after(async () => {
  if (!HAS_DB) return;
  await pool.query('UPDATE mac_app_config SET app_use_mode = $1', [config.app_use_mode]);
  await pool.query('DELETE FROM app_use WHERE serial_number LIKE $1', [`${tag}%`]);
  await pool.query('DELETE FROM mac_app_devices WHERE serial_number LIKE $1', [`${tag}%`]);
  await pool.query('DELETE FROM integration_devices WHERE external_id LIKE $1', [`${tag}%`]);
  await pool.query('DELETE FROM classes WHERE id = $1', [classId]);
  await pool.query('DELETE FROM schools WHERE id = $1', [schoolId]);
  await pool.query('UPDATE users SET is_active = false WHERE id = ANY($1)', [Object.values(people).map(p => p.id)]);
  server.close();
  unlockMacAppConfig();
});

test('app use is saved for the assigned student, and a repeat is not counted twice', options, async () => {
  const first = used(60);
  const reply = await checkIn('KID', KEY, first);
  assert.equal(reply.record_app_use, true);
  assert.equal(reply.app_use_hours, null);
  assert.equal(reply.app_use_received, first.app_use.batch);
  await checkIn('KID', KEY, first);
  await checkIn('KID', KEY, used(30));
  assert.deepEqual(await stored('KID'), [{ app_id: 'com.example.game', seconds: 90, user_id: people.kid.id }]);
});

test('only a Mac with its own key can report as that Mac', options, async () => {
  assert.equal((await checkIn('LOCK', null, { computer_name: 'Old app', ...used(60) })).record_app_use, false, 'an app without a key');
  await checkIn('LOCK', KEY, { computer_name: 'Real' });
  for (const key of [OTHER, null, 'nonsense']) {
    const reply = await checkIn('LOCK', key, { computer_name: 'Fake', ...used(60) });
    assert.equal(reply.record_app_use, false);
    assert.equal(reply.location_every, null);
    assert.equal(typeof reply.gate_enabled, 'boolean', 'it still gets its settings');
  }
  let row = await mac('LOCK');
  assert.equal(row.computer_name, 'Real');
  assert.ok(row.key_conflict_at);
  assert.equal(row.key_hash, undefined, 'the hash stays on the server');
  assert.deepEqual(await stored('LOCK'), []);

  assert.equal((await call('helper', 'POST', `/mac-app/devices/${tag}-LOCK/reset-key`)).status, 403);
  assert.equal((await call('boss', 'POST', `/mac-app/devices/${tag}-GONE/reset-key`)).status, 404);
  assert.equal((await call('boss', 'POST', `/mac-app/devices/${tag}-LOCK/reset-key`)).status, 200);
  await checkIn('LOCK', OTHER, { computer_name: 'Reinstalled' });
  row = await mac('LOCK');
  assert.equal(row.computer_name, 'Reinstalled');
  assert.equal(row.key_conflict_at, null);
});

test('uptime becomes the time of the last restart', options, async () => {
  await checkIn('KID', KEY, { uptime_seconds: 3600 });
  assert.ok(Math.abs(Date.now() - 3_600_000 - new Date((await mac('KID')).booted_at)) < 60_000);
  await checkIn('KID', KEY, { uptime_seconds: -5 });
  assert.equal((await mac('KID')).booted_at, null);
});

test('staff Macs are not recorded, and each school picks when', options, async () => {
  assert.equal((await checkIn('STAFF', KEY, used(60))).record_app_use, false);
  assert.deepEqual(await stored('STAFF'), []);

  assert.equal((await call('helper', 'PUT', '/mac-app/app-use-mode', { mode: 'off' })).status, 403);
  assert.equal((await call('boss', 'PUT', '/mac-app/app-use-mode', { mode: 'sometimes' })).status, 400);
  await call('boss', 'PUT', '/mac-app/app-use-mode', { mode: 'off' });
  assert.equal((await checkIn('KID', KEY, used(500))).record_app_use, false);
  assert.equal((await stored('KID'))[0].seconds, 90);

  await call('boss', 'PUT', '/mac-app/app-use-mode', { mode: 'school_hours' });
  const { rows: [{ id }] } = await pool.query(`SELECT id FROM bell_schedules WHERE is_default`);
  const add = (label, start, end, days) => pool.query(
    'INSERT INTO bell_schedule_periods (schedule_id, period_label, start_time, end_time, days_of_week) VALUES ($1, $2, $3, $4, $5)',
    [id, `${tag}${label}`, start, end, days]);
  assert.deepEqual((await checkIn('KID', KEY)).app_use_hours, [], 'no bell schedule: never');
  await add(1, '08:00', '09:00', [1, 3]);
  await add(2, '14:00', '15:10', [1]);
  try {
    assert.deepEqual((await checkIn('KID', KEY)).app_use_hours,
      [{ day: 1, start: '08:00', end: '15:10' }, { day: 3, start: '08:00', end: '09:00' }]);
  } finally {
    await pool.query('DELETE FROM bell_schedule_periods WHERE period_label LIKE $1', [`${tag}%`]);
    await call('boss', 'PUT', '/mac-app/app-use-mode', { mode: 'always' });
  }
});

test('reports: teachers see their own students only, and filters narrow it', options, async () => {
  await checkIn('OTHER', KEY, used(200, 'com.example.notes'));
  await checkIn('SPARE', KEY, used(300, 'com.example.notes'));
  const ours = (r) => r.body.people.filter(p => (p.email || p.serial_number).toUpperCase().includes(tag)).map(p => p.seconds);

  assert.deepEqual(ours(await report('boss')), [300, 200, 90], 'an unassigned Mac is listed by itself');
  const teacher = await report('teacher');
  assert.deepEqual(teacher.body.people.map(p => p.user_id), [people.kid.id]);
  assert.deepEqual(teacher.body.apps, [{ app_id: 'com.example.game', app_name: 'game', seconds: 90, background_seconds: 0, people: 1 }]);
  assert.deepEqual(teacher.body.total, { seconds: 90, people: 1 });
  assert.deepEqual((await report('teacher', `&student_id=${people.other.id}`)).body.people, []);
  assert.deepEqual((await report('teacher', `&serial=${tag}-SPARE`)).body.people, []);
  assert.deepEqual((await report('boss', `&class_id=${classId}`)).body.people.map(p => p.seconds), [90]);
  assert.deepEqual((await report('boss', `&school_id=${schoolId}`)).body.people.map(p => p.seconds), [200]);
  assert.deepEqual((await report('boss', `&serial=${tag}-SPARE`)).body.apps.map(a => a.seconds), [300]);
  assert.equal((await report('helper')).status, 403);
  assert.equal((await report('boss', '&class_id=1')).status, 400);
  assert.equal((await call('boss', 'GET', '/mac-app-use/summary?from=2026-02-31&to=x')).status, 400);
});

test('background apps are kept apart, and a day can be looked at by time', options, async () => {
  const now = Math.floor(Date.now() / 1000);
  const ago = (from, to, id) => ({ day: today, id, start: now - from, end: now - to });
  const send = (entries, sessions, active) => checkIn('OTHER', KEY, { app_use: { batch: `${tag}-${++batches}`, entries, sessions, active } });
  const entry = (id, seconds, background_seconds) => ({ day: today, id, name: id.toUpperCase(), seconds, background_seconds });
  await send([entry('pages', 1200, 0), entry('music', 0, 1200)],
    [ago(3000, 2400, 'pages'), ago(2400, 1800, 'pages')], [ago(3000, 2400, ''), ago(2399, 1800, '')]);
  await send([entry('pages', 300, 0), entry('chess', 300, 0)],
    [ago(1790, 1500, 'pages'), ago(1500, 1200, 'chess'), ago(600, 300, 'pages')], [ago(1790, 1200, ''), ago(600, 300, '')]);

  const { body } = await report('boss', `&student_id=${people.other.id}`);
  assert.deepEqual(body.apps.find(a => a.app_id === 'music'), { app_id: 'music', app_name: 'MUSIC', seconds: 0, background_seconds: 1200, people: 1 });
  assert.equal(body.total.seconds, 200 + 1200 + 600, 'background time does not add to screen time');
  assert.deepEqual(body.days, [{ day: today, seconds: 2000 }]);

  const timeline = (who, extra) => call(who, 'GET', `/mac-app-use/timeline?day=${today}${extra}`);
  const mine = (await timeline('boss', `&student_id=${people.other.id}`)).body;
  assert.deepEqual(mine.map(s => [s.app_name, s.started - now, s.ended - now]),
    [['PAGES', -3000, -1500], ['CHESS', -1500, -1200], ['PAGES', -600, -300]]);
  assert.deepEqual((await timeline('teacher', `&student_id=${people.other.id}`)).body, [], 'not their student');
  assert.equal((await timeline('helper', `&student_id=${people.other.id}`)).status, 403);
  assert.equal((await timeline('boss', '')).status, 400);

  const { rows } = await pool.query(
    `SELECT source, device_type, EXTRACT(EPOCH FROM started_at)::float8 - $2 AS s, EXTRACT(EPOCH FROM ended_at)::float8 - $2 AS e
     FROM screen_time_intervals WHERE student_id = $1 ORDER BY started_at`, [people.other.id, now]);
  assert.deepEqual(rows, [{ source: 'mac', device_type: 'mac', s: -3000, e: -1200 }, { source: 'mac', device_type: 'mac', s: -600, e: -300 }]);
});

test('two Macs at once stay apart in a timeline', () => {
  const row = (serial_number, started, ended) => ({ app_id: 'a', app_name: 'A', serial_number, started, ended });
  assert.deepEqual(joinSessions([row('1', 0, 60), row('2', 30, 90), row('1', 100, 160)]), [row('1', 0, 160), row('2', 30, 90)]);
});

test('the school sets how long without a touch counts', options, async () => {
  const { rows: [saved] } = await pool.query(`DELETE FROM settings WHERE key = 'screen_time_idle_minutes' RETURNING value`);
  const limits = async () => { const r = await checkIn('KID', KEY); return [r.idle_limit, r.watching_limit]; };
  try {
    assert.deepEqual(await limits(), [600, 7200]);
    assert.equal((await call('boss', 'PUT', '/settings/screen-time-idle', { minutes: 15 })).body.minutes, 15);
    assert.deepEqual(await limits(), [900, 7200]);
    for (const minutes of [0, 7, '10', null]) assert.equal((await call('boss', 'PUT', '/settings/screen-time-idle', { minutes })).status, 400);
    assert.equal((await call('teacher', 'PUT', '/settings/screen-time-idle', { minutes: 5 })).status, 403);
    assert.deepEqual((await call('boss', 'GET', '/settings/screen-time-idle')).body, { minutes: 15, choices: [5, 10, 15, 20, 30] });
  } finally {
    await pool.query(`DELETE FROM settings WHERE key = 'screen_time_idle_minutes'`);
    if (saved) await pool.query(`INSERT INTO settings (key, value) VALUES ('screen_time_idle_minutes', $1)`, [saved.value]);
  }
});

test('app use is deleted after a year', options, async () => {
  await pool.query(`INSERT INTO app_use (day, serial_number, console_user, app_id, app_name, seconds)
    VALUES (CURRENT_DATE - 366, $1, 'kid', 'old', 'old', 1), (CURRENT_DATE - 364, $1, 'kid', 'kept', 'kept', 1)`, [`${tag}-OLD`]);
  await prune();
  assert.deepEqual((await stored('OLD')).map(r => r.app_id), ['kept']);
});
