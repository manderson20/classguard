// Times of day follow the school's clock, not the server's (UTC in a container).
// The database parts need the migrated test database CI provides.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const HAS_DB = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const db = require('../src/db');
const { clock, reached, dayEdge, isTimeZone } = require('../src/services/schoolTime');
const scheduler = require('../src/services/scheduler');
const { computeTeacherUtilization } = require('../src/services/teacherUtilization');
const Z = 'America/Chicago';
const at = s => new Date(s);
const minute = (time, s) => reached(time, new Date(at(s) - 60_000), at(s), Z);

// Everything here runs in one transaction that is rolled back, so the time zone
// never changes for tests running beside this one.
let client; const real = { query: db.query, pool: db.pool.query };
const tag = `tz${Date.now()}`;
before(async () => {
  if (!HAS_DB) return;
  client = await db.pool.connect();
  await client.query('BEGIN');
  db.pool.query = (...a) => client.query(...a);
});
after(async () => {
  if (client) { await client.query('ROLLBACK'); db.pool.query = real.pool; client.release(); }
  await db.pool.end().catch(() => {});
  require('../src/redis').disconnect();
});

test('the school clock follows daylight saving, midnight and the weekday', () => {
  assert.deepEqual(clock(at('2026-12-29T14:10:30Z'), Z), { date: '2026-12-29', time: '08:10', day: 2 });
  assert.deepEqual(clock(at('2026-07-01T13:10:00Z'), Z), { date: '2026-07-01', time: '08:10', day: 3 });
  assert.deepEqual(clock(at('2026-12-28T06:00:00Z'), Z), { date: '2026-12-28', time: '00:00', day: 1 });
  assert.equal(clock(at('2026-12-28T05:59:00Z'), Z).day, 0);
});

test('a time of day is reached once a day, also on the night it is skipped', () => {
  assert.equal(minute('02:30', '2026-12-29T08:30:00Z'), true);
  assert.equal(minute('02:30', '2026-12-29T08:31:00Z'), false);
  assert.equal(minute('02:30', '2026-12-29T02:30:00Z'), false);
  assert.equal(minute('00:00', '2026-12-29T06:00:00Z'), true);
  assert.equal(minute('02:30', '2027-03-14T08:00:00Z'), true, '01:59 is followed by 03:00');
  assert.equal(minute('02:30', '2027-03-14T08:30:00Z'), false);
});

test('nightly jobs run once a night on the school clock', options, async () => {
  await client.query(`INSERT INTO settings (key, value) VALUES ('time_zone', $1) ON CONFLICT (key) DO UPDATE SET value = $1`, [Z]);
  const ran = [];
  scheduler.nightly('01:30', () => ran.push('daily'));
  scheduler.nightly('01:30', { day: 1 }, () => ran.push('monday'));
  // Sunday 2026-11-01: 01:30 happens twice that night
  for (let t = +at('2026-11-01T05:00:00Z'); t <= +at('2026-11-01T09:00:00Z'); t += 60_000) await scheduler.runNightlyJobs(new Date(t));
  assert.deepEqual(ran, ['daily']);
});

test('date pickers mean whole school days', options, async () => {
  assert.equal((await dayEdge('2026-12-29')).toISOString(), '2026-12-29T06:00:00.000Z');
  assert.equal((await dayEdge('2026-12-29', { end: true })).toISOString(), '2026-12-30T06:00:00.000Z');
  assert.equal((await dayEdge('2026-12-29T01:00:00Z')).toISOString(), '2026-12-29T01:00:00.000Z');
  assert.deepEqual([await isTimeZone(Z), await isTimeZone('+05:00'), await isTimeZone('Nowhere/Here'), await isTimeZone(null)], [true, false, false, false]);
});

test('a lesson starts and ends with its period, and device activity counts that period', options, async () => {
  const one = async (sql, params) => (await client.query(sql, params)).rows[0];
  const person = (n, role) => one(`INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id`, [`${n}.${tag}@example.test`, n, role]);
  const teacher = await person('teacher', 'teacher');
  const student = await person('student', 'student');
  await client.query('UPDATE bell_schedules SET is_default = false');
  const schedule = await one(`INSERT INTO bell_schedules (name, is_default) VALUES ($1, true) RETURNING id`, [tag]);
  await client.query(`INSERT INTO bell_schedule_periods (schedule_id, period_label, start_time, end_time, days_of_week) VALUES ($1, $2, '08:10', '09:00', '{2}')`, [schedule.id, tag]);
  const cls = await one(`INSERT INTO classes (name, teacher_id, period, is_active, auto_start_lessons) VALUES ($1, $2, $3, true, true) RETURNING id`, [tag, teacher.id, tag]);
  await client.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [cls.id, student.id]);
  const lessons = async () => (await client.query('SELECT ends_at FROM lesson_sessions WHERE class_id = $1', [cls.id])).rows;

  await scheduler.autoStartLessons(at('2026-12-29T08:10:00Z')); // 08:10 in UTC, 02:10 at school
  assert.equal((await lessons()).length, 0);
  await scheduler.autoStartLessons(at('2026-12-29T14:10:20Z'));
  assert.deepEqual((await lessons()).map(l => l.ends_at.toISOString()), ['2026-12-29T15:00:00.000Z']);

  await client.query(`INSERT INTO screen_time_intervals (student_id, started_at, last_heartbeat_at, ended_at) VALUES ($1, $2, $3, $3)`,
    [student.id, '2026-12-22T14:20:00Z', '2026-12-22T14:30:00Z']);
  await computeTeacherUtilization('2026-12-22', '2026-12-22');
  const used = await one('SELECT active_student_seconds::int AS s FROM teacher_period_utilization WHERE class_id = $1', [cls.id]);
  assert.equal(used.s, 600);
});
