// Screen time from several devices, through the real API and database. The
// database tests are skipped without DATABASE_URL.
const { test, before, after } = require('node:test');
const assert  = require('node:assert/strict');
const crypto  = require('node:crypto');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const screenTime = require('../src/services/screenTime');
const { pool }   = require('../src/db');

const MIN = 60_000;
const NOW = Date.now();
const id  = () => crypto.randomUUID();

test('a wrong clock is corrected, and only believable stretches are kept', () => {
  const day = 86_400_000;
  const parse = (x, now = NOW) => screenTime.parseStretches({ now, stretches: [x] }, NOW).map(s => [s.start - NOW, s.end - NOW]);
  assert.deepEqual(parse({ id: id(), start: NOW - 5 * MIN, end: NOW }), [[-5 * MIN, 0]]);
  assert.deepEqual(parse({ id: id(), start: NOW + day - 5 * MIN, end: NOW + day }, NOW + day), [[-5 * MIN, 0]], 'a day ahead');
  assert.deepEqual(parse({ id: id(), start: NOW - 5 * MIN, end: NOW + MIN }), [[-5 * MIN, 0]], 'never in the future');
  for (const bad of [null, { id: 'x', start: NOW - MIN, end: NOW }, { id: id(), start: NOW, end: NOW - MIN }, { id: id(), start: '1', end: NOW },
    { id: id(), start: NOW - 2 * day, end: NOW }, { id: id(), start: NOW - 40 * day, end: NOW - 40 * day + MIN }]) assert.deepEqual(parse(bad), []);
  assert.deepEqual(screenTime.parseStretches(null), []);
});

const tag = `s${NOW}`;
const people = {};
let server, base, classId;

async function call(who, method, path, body) {
  const p = people[who];
  const token = require('jsonwebtoken').sign({ userId: p.id, email: p.email, role: p.role }, require('../src/config').jwt.secret);
  const res = await fetch(base + path, { method, body: body && JSON.stringify(body),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } });
  return { status: res.status, body: await res.json() };
}
const at = (time) => Date.parse(`2026-12-${time}:00-06:00`); // the school's clock
const add = (who, type, from, to, source = 'chrome') => screenTime.saveStretches(people[who].id, { deviceType: type, source },
  [{ id: id(), start: new Date(at(from)), end: new Date(at(to)) }]);
const range = `from=${new Date(at('01T00:00')).toISOString()}&to=${new Date(at('31T00:00')).toISOString()}`;
const list = async (who, r = range) => (await call(who, 'GET', `/screen-time/summary?limit=200&${r}`)).body.students.filter(s => s.email.includes(tag));

before(async () => {
  if (!HAS_DB) return;
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/extension', require('../src/routes/extension'));
  app.use('/screen-time', require('../src/routes/screenTime'));
  app.use('/settings', require('../src/routes/settings'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const [name, role] of [['boss', 'superadmin'], ['teacher', 'teacher'], ['kid', 'student'], ['other', 'student'], ['live', 'student']]) {
    ({ rows: [people[name]] } = await pool.query('INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id, email, role',
      [`${name}.${tag}@example.test`, name, role]));
  }
  ({ rows: [{ id: classId }] } = await pool.query('INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [tag, people.teacher.id]));
  await pool.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [classId, people.kid.id]);

  await add('kid', 'chromebook', '08T10:00', '08T11:00');
  await add('kid', 'mac', '08T10:30', '08T11:30');        // Chrome and the
  await add('kid', 'mac', '08T10:20', '08T11:20', 'mac'); // Mac app, together
  await add('kid', 'chromebook', '09T23:30', '10T00:15');
  await add('other', 'windows', '08T09:00', '08T09:10');
});

after(async () => {
  if (!HAS_DB) return;
  const ids = Object.values(people).map(p => p.id);
  await pool.query('DELETE FROM screen_time_intervals WHERE student_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM devices WHERE current_user_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM classes WHERE id = $1', [classId]);
  await pool.query('UPDATE users SET is_active = false WHERE id = ANY($1)', [ids]);
  server.close();
});

test('time on several devices at once counts once', options, async () => {
  const [kid, other] = await list('boss');
  assert.equal(kid.active_seconds, (90 + 45) * 60);
  assert.deepEqual(kid.device_types, { chromebook: 105 * 60, mac: 70 * 60 });
  assert.equal(other.active_seconds, 600);
  const part = `from=${new Date(at('08T11:10')).toISOString()}&to=${new Date(at('08T11:15')).toISOString()}`;
  assert.deepEqual((await list('boss', part)).map(s => s.active_seconds), [300]);
});

test('teachers see their own students only', options, async () => {
  assert.deepEqual((await list('teacher')).map(s => s.id), [people.kid.id]);
  assert.equal((await call('teacher', 'GET', `/screen-time/daily?student_id=${people.other.id}`)).status, 403);
});

test('a stretch over midnight is split between the days', options, async () => {
  assert.deepEqual(await screenTime.byDay(people.kid.id, new Date(at('01T00:00')), new Date(at('31T00:00')), 'America/Chicago'), [
    { day: '2026-12-08', active_seconds: 5400, device_types: { chromebook: 3600, mac: 4200 } },
    { day: '2026-12-09', active_seconds: 1800, device_types: { chromebook: 1800 } },
    { day: '2026-12-10', active_seconds: 900, device_types: { chromebook: 900 } },
  ]);
});

test('a device put away while in use counts until it was last heard from', options, async () => {
  await pool.query(`INSERT INTO screen_time_intervals (student_id, started_at, last_heartbeat_at) VALUES ($1, $2, $3)`,
    [people.other.id, new Date(at('12T15:00')), new Date(at('12T15:20'))]);
  assert.equal((await list('boss')).find(s => s.id === people.other.id).active_seconds, 1800);
});

test('a heartbeat saves a stretch once, lets it grow, and never touches another student\'s', options, async () => {
  const stretch = { id: id(), start: NOW - 10 * MIN, end: NOW - 5 * MIN };
  const beat = (who, end) => call(who, 'POST', '/extension/heartbeat', { screen_time: { now: Date.now(), os: 'cros', stretches: [{ ...stretch, end }] } });
  const saved = async () => (await pool.query('SELECT student_id, device_type, EXTRACT(EPOCH FROM ended_at - started_at)::int AS s FROM screen_time_intervals WHERE id = $1', [stretch.id])).rows;
  const { body } = await beat('live', NOW - 5 * MIN);
  assert.equal(body.record_screen_time, true);
  assert.equal(body.screen_time_idle_minutes, await require('../src/services/screenTimeIdle').getIdleMinutes());
  await beat('live', NOW - 2 * MIN);
  await beat('live', NOW - 4 * MIN);
  await beat('other', NOW);
  assert.deepEqual(await saved(), [{ student_id: people.live.id, device_type: 'chromebook', s: 480 }]);
});

test('staff are not recorded, and an older extension still is', options, async () => {
  const stretches = [{ id: id(), start: NOW - MIN, end: NOW }];
  assert.equal((await call('teacher', 'POST', '/extension/heartbeat', { screen_time: { now: NOW, os: 'mac', stretches } })).body.record_screen_time, false);
  const count = async (who) => (await pool.query('SELECT COUNT(*)::int AS n FROM screen_time_intervals WHERE student_id = $1', [people[who].id])).rows[0].n;
  assert.equal(await count('teacher'), 0);
  const before = await count('live');
  assert.equal('record_screen_time' in (await call('live', 'POST', '/extension/heartbeat', { idle_state: 'active' })).body, false);
  await new Promise(done => setTimeout(done, 200));
  assert.equal(await count('live'), before + 1);
});

test('one setting decides how long both are kept, and nothing goes before the first cleanup', options, async () => {
  const keep = require('../src/services/usageRetention');
  const KEYS = [keep.KEEP_KEY, keep.START_KEY];
  const { rows: was } = await pool.query('SELECT key, value FROM settings WHERE key = ANY($1)', [KEYS]);
  const put = (key, value) => pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, value]);
  const choose = (who, keep_days) => call(who, 'PUT', '/settings/usage-retention', { keep_days });
  const old = people.boss.id;
  await pool.query(`INSERT INTO screen_time_intervals (student_id, started_at, ended_at, last_heartbeat_at)
    SELECT $1, t, t, t FROM unnest(ARRAY[1200, 400, 100]) AS d, LATERAL (SELECT NOW() - make_interval(days => d) AS t) x`, [old]);
  await pool.query(`INSERT INTO app_use (day, serial_number, console_user, app_id, app_name, seconds)
    SELECT CURRENT_DATE - d, $1, 'kid', 'a', 'A', 1 FROM unnest(ARRAY[1200, 400, 100]) AS d`, [tag]);
  const left = async () => {
    await keep.prune();
    const count = async (sql, v) => (await pool.query(sql, [v])).rows[0].n;
    return [await count('SELECT COUNT(*)::int AS n FROM screen_time_intervals WHERE student_id = $1', old),
      await count('SELECT COUNT(*)::int AS n FROM app_use WHERE serial_number = $1', tag)];
  };
  try {
    const { cleanup_from: first, keep_days: days } = await keep.get();
    assert.equal(days, 365, 'a year, unless someone chose');
    assert.ok(Date.parse(first) > Date.now(), 'the update sets a first cleanup');
    assert.deepEqual(await left(), [3, 3], 'still waiting');
    await pool.query('DELETE FROM settings WHERE key = $1', [keep.START_KEY]);
    assert.deepEqual(await left(), [3, 3], 'no date: nothing is deleted');
    assert.ok(Date.parse((await keep.get()).cleanup_from) > Date.now(), 'and it waits again');
    await put(keep.START_KEY, new Date(Date.now() - 1000).toISOString());
    await put(keep.KEEP_KEY, 'nonsense');
    assert.deepEqual(await left(), [3, 3]);

    assert.equal((await choose('teacher', 90)).status, 403);
    for (const bad of [1, -1, '90', null]) assert.equal((await choose('boss', bad)).status, 400);
    assert.equal((await choose('boss', 0)).body.keep_days, 0);
    assert.deepEqual(await left(), [3, 3], 'forever');
    await choose('boss', 1095);
    assert.deepEqual(await left(), [2, 2]);
    await pool.query('DELETE FROM settings WHERE key = $1', [keep.KEEP_KEY]);
    assert.deepEqual(await left(), [1, 1], 'the default');
  } finally {
    await pool.query('DELETE FROM settings WHERE key = ANY($1)', [KEYS]);
    for (const { key, value } of was) await put(key, value);
    await pool.query('DELETE FROM app_use WHERE serial_number = $1', [tag]);
    await pool.query('DELETE FROM audit_log WHERE actor_id = $1', [old]);
  }
});
