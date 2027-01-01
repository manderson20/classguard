// The nightly people and roster sync, against the real database with Google
// and OneRoster replaced. Rolled back at the end.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const HAS_DB = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };
process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

let client, pool, realQuery, google, rosterSync;
const tag = `rs${Date.now()}`;
const rows = async (sql, params) => (await client.query(sql, params)).rows;
const one  = async (sql, params) => (await rows(sql, params))[0];
const person = (n, extra = {}) => one(
  `INSERT INTO users (email, full_name, role, google_id) VALUES ($1, $2, 'student', $3) RETURNING id, email`,
  [`${n}.${tag}@example.test`, n, extra.google_id ?? null]);

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  google = require('../src/services/google');
  rosterSync = require('../src/services/rosterSync');
  client = await pool.connect();
  realQuery = pool.query;
  await client.query('BEGIN');
  pool.query = (...a) => client.query(...a);
});
after(async () => {
  if (!client) return;
  await client.query('ROLLBACK');
  pool.query = realQuery;
  client.release();
  await pool.end();
});

const directory = (users) => ({ users: { list: async () => ({ data: { users } }) } });

test('the Google sync turns off a few leavers, but a big part of the school only when someone agrees', options, async () => {
  // Other test files add accounts to the same database at the same time, so
  // this one gets an empty table.
  await client.query('CREATE TEMP TABLE users (LIKE public.users INCLUDING ALL) ON COMMIT DROP');
  const people = [];
  for (let i = 0; i < 60; i++) people.push({ id: `${tag}-${i}`, primaryEmail: `g${i}.${tag}@example.test`, orgUnitPath: '/Students' });
  const active = async () => (await one(`SELECT COUNT(*)::int AS n FROM users WHERE google_id LIKE $1 AND is_active`, [`${tag}-%`])).n;

  await google.syncUsers(directory(people), null);
  assert.equal(await active(), 60);
  assert.equal((await google.syncUsers(directory(people.slice(0, 55)), null)).problem, null);
  assert.equal(await active(), 55);
  const cut = await google.syncUsers(directory(people.slice(0, 10)), null);
  assert.match(cut.problem, /^45 of 55 accounts/);
  assert.equal(await active(), 55);
  assert.equal(cut.missing, 45);
  assert.match(cut.problem, /missing from Google's list of 10 people, so nobody was turned off\. They are 45 students, last in \/Students \(45\)\./);
  assert.equal(cut.held, true);
  await google.syncUsers(directory(people.slice(0, 10)), null, { turnOff: 44 });
  assert.equal(await active(), 55, 'more are missing than someone agreed to');
  assert.equal((await google.syncUsers(directory([]), null, { turnOff: 55 })).missing, 0);
  assert.equal(await active(), 55, 'an empty answer turns nobody off');
  await google.syncUsers(directory(people.slice(0, 10)), null, { turnOff: 45 });
  assert.equal(await active(), 10);
  await client.query('DROP TABLE pg_temp.users');
});

test('people who left a Google group leave it here, unless Google refuses to list it', options, async () => {
  const [stays, left] = [await person('stays'), await person('left')];
  let members = [stays, left];
  const admin = {
    groups:  { list: async () => ({ data: { groups: [{ name: tag, email: `${tag}@example.test` }] } }) },
    members: { list: async () => {
      if (!members) throw Object.assign(new Error('denied'), { code: 404 });
      return { data: { members: members.map(m => ({ email: m.email })) } };
    } },
  };
  const inGroup = async () => (await rows(
    `SELECT gm.user_id FROM group_members gm JOIN groups g ON g.id = gm.group_id WHERE g.google_group_email = $1`, [`${tag}@example.test`])).map(r => r.user_id).sort();
  await google.syncGroups(admin, null);
  assert.deepEqual(await inGroup(), [stays.id, left.id].sort());
  members = null;
  await google.syncGroups(admin, null);
  assert.equal((await inGroup()).length, 2);
  members = [stays];
  await google.syncGroups(admin, null);
  assert.deepEqual(await inGroup(), [stays.id]);
});

test('a dropped student leaves the class, one added by hand stays', options, async () => {
  const cls = await one(`INSERT INTO classes (name, sync_source) VALUES ($1, 'oneroster') RETURNING id`, [tag]);
  const [kept, dropped, byHand] = [await person('kept'), await person('dropped'), await person('byhand')];
  for (const [p, source] of [[kept, 'oneroster'], [dropped, 'oneroster'], [byHand, 'manual']]) {
    await client.query('INSERT INTO class_members (class_id, student_id, sync_source) VALUES ($1, $2, $3)', [cls.id, p.id, source]);
  }
  await rosterSync.dropMissingStudents(cls.id, 'oneroster', [kept.id]);
  const left = (await rows('SELECT student_id FROM class_members WHERE class_id = $1', [cls.id])).map(r => r.student_id).sort();
  assert.deepEqual(left, [kept.id, byHand.id].sort());
});

test('only sources someone has synced before run at night, and errors are kept', options, async () => {
  await client.query(`DELETE FROM settings WHERE key IN ('last_google_sync', 'last_classroom_sync')`);
  await client.query('DELETE FROM oneroster_sources');
  const ran = [];
  const real = google.syncAll;
  google.syncAll = async (...args) => { ran.push(args); throw new Error('no access'); };
  await rosterSync.runNightly();
  assert.deepEqual(ran, []);
  await client.query(`INSERT INTO settings (key, value) VALUES ('last_google_sync', '2026-12-01')`);
  await rosterSync.runNightly();
  google.syncAll = real;
  assert.deepEqual(ran, [[null]]);
  assert.equal((await one(`SELECT value FROM settings WHERE key = 'last_google_error'`)).value, 'no access');
});
