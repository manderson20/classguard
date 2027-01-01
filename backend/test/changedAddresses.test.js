// People whose email address changed, in each sync and when a Chromebook signs
// in, against the real database. Everything is rolled back at the end.
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert  = require('node:assert/strict');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };
process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

const tag = `ca${Date.now()}`;
const at  = name => `${name}.${tag}@example.test`;
let pool, google, classroom, oneRoster, client, realQuery, source;

// Each statement gets a savepoint, so that a refused one doesn't end the
// transaction, as in the real thing.
async function run(...args) {
  await client.query('SAVEPOINT s');
  try { return await client.query(...args); } catch (err) { await client.query('ROLLBACK TO SAVEPOINT s'); throw err; }
}

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  google = require('../src/services/google');
  google.getServiceAccountAuth = async () => ({});
  classroom = require('../src/services/googleClassroom');
  oneRoster = require('../src/services/oneRoster');
});
beforeEach(async () => {
  if (!HAS_DB) return;
  client = await pool.connect();
  realQuery = pool.query;
  await client.query('BEGIN');
  pool.query = run;
});
afterEach(async () => {
  if (!HAS_DB) return;
  pool.query = realQuery;
  await client.query('ROLLBACK');
  client.release();
});
after(() => HAS_DB && pool.end());

// Other test files add accounts to the same database at the same time, and a
// Google sync looks at every account. So those tests get an empty table.
const ownUsers = () => run('CREATE TEMP TABLE users (LIKE public.users INCLUDING ALL) ON COMMIT DROP');
const add = async (name, ids = {}) => (await run(
  `INSERT INTO users (email, full_name, role, google_id, oneroster_sourced_id) VALUES ($1, $2, 'student', $3, $4) RETURNING id`,
  [at(name), name, ids.google ?? null, ids.roster ?? null])).rows[0].id;
const get = async id => (await run('SELECT email, google_id, oneroster_sourced_id AS roster, is_active FROM users WHERE id = $1', [id])).rows[0];
const idOf = async email => (await run('SELECT id FROM users WHERE email = $1', [email])).rows[0]?.id;
const directoryOf = people => ({ users: { list: async () => ({ data: {
  users: people.map(([id, name]) => ({ id: `${tag}-${id}`, primaryEmail: at(name), name: { fullName: name }, orgUnitPath: '/' })),
} }) } });
const syncGoogle = people => google.syncUsers(directoryOf(people), null);

test('Google: the account follows the person, also when two swap addresses', options, async () => {
  await ownUsers();
  const [ann, bea, cal] = [await add('ann', { google: `${tag}-1` }), await add('bea', { google: `${tag}-2` }), await add('cal', { google: `${tag}-3` })];
  assert.equal((await syncGoogle([[1, 'ann.new'], [2, 'cal'], [3, 'bea']])).problem, null);
  assert.equal((await get(ann)).email, at('ann.new'));
  assert.equal((await get(bea)).email, at('cal'));
  assert.equal((await get(cal)).email, at('bea'));
});

test('Google: someone new with an old address gets their own account', options, async () => {
  await ownUsers();
  const old = await add('sam', { google: `${tag}-old` });
  assert.equal((await syncGoogle([['new', 'sam']])).problem, null);
  const was = await get(old);
  assert.deepEqual([was.email, was.google_id, was.is_active], [`former-${old.slice(0, 8)}.${at('sam')}`, `${tag}-old`, false]);
  assert.equal((await get(await idOf(at('sam')))).google_id, `${tag}-new`);
  const { rows } = await run('SELECT action, details FROM audit_log WHERE target_id = $1', [old]);
  assert.deepEqual(rows, [{ action: 'account_address_given_up', details: { address: at('sam'), now_used_by_google_id: `${tag}-new` } }]);
});

test('Google: only accounts never linked to Google stay on when they are not in Google', options, async () => {
  await ownUsers();
  const [left, linked, made] = [await add('left', { google: `${tag}-1` }), await add('linked', { google: `local:${tag}-a` }), await add('made', { google: `local:${tag}-b` })];
  await run(`UPDATE users SET password_hash = 'x' WHERE id = ANY($1)`, [[left, linked, made]]);
  await syncGoogle([[2, 'linked']]);
  assert.deepEqual([(await get(left)).is_active, (await get(linked)).google_id, (await get(made)).is_active], [false, `${tag}-2`, true]);
  await syncGoogle([[3, 'else']]);
  assert.deepEqual([(await get(linked)).is_active, (await get(made)).is_active], [false, true]);
});

test('Google: an address another account here has is reported, and the rest still syncs', options, async () => {
  await ownUsers();
  const [ann, made, oneRosterOnly] = [await add('ann', { google: `${tag}-1` }), await add('taken', { google: `local:${tag}` }), await add('kim')];
  const { problem } = await syncGoogle([[1, 'taken'], [2, 'x'.repeat(300)], [3, 'kim'], [4, 'zoe']]);
  assert.match(problem, /^Everything else is up to date, but 2 records need a look\./);
  assert.match(problem, new RegExp(`ann\\.${tag}@example\\.test is now taken\\.${tag}@example\\.test in Google, but another ClassGuard account \\(taken\\)`));
  assert.match(problem, /was skipped: value too long/);
  assert.equal((await get(ann)).email, at('ann'));
  assert.deepEqual([(await get(made)).google_id, (await get(made)).is_active], [`local:${tag}`, true], 'an account made here stays on');
  assert.equal((await get(oneRosterOnly)).google_id, `${tag}-3`);
  assert.ok(await idOf(at('zoe')));
  const { rows } = await run(`SELECT 1 FROM audit_log WHERE action = 'sync_record_problem' AND details->>'problem' LIKE $1`, [`%${tag}%`]);
  assert.equal(rows.length, 2);
});

test('Google: catching up after a summer', options, async () => {
  await ownUsers();
  // 100 seniors left, 100 new students came (10 got a senior's address), 20
  // students have a new name, and 5 teachers left.
  const insert = (from, to, name, ou, role = 'student') => run(
    `INSERT INTO users (google_id, email, full_name, role, google_ou)
     SELECT $1 || i, $2 || i || $3, $2 || i, $4, $5 FROM generate_series($6::int, $7::int) i`,
    [`${tag}-`, name, at(''), role, ou, from, to]);
  await insert(1, 200, 'kid', '/Students/Grade 9');
  await insert(201, 300, 'senior', '/Students/Class of 2026');
  await insert(301, 305, 'teacher', '/Employees', 'teacher');
  const list = [];
  for (let i = 1; i <= 200; i++) list.push([i, i <= 20 ? `renamed${i}` : `kid${i}`]);
  for (let i = 401; i <= 500; i++) list.push([i, i <= 410 ? `senior${i - 200}` : `new${i}`]);

  const first = await syncGoogle(list);
  assert.equal(first.missing, 105);
  assert.match(first.problem, /^105 of 405 accounts are missing from Google's list of 300 people, so nobody was turned off\. They are 100 students, last in \/Students\/Class of 2026 \(100\); and 5 staff accounts, last in \/Employees \(5\)\. Everyone in Google's list was updated\.$/);
  const seen = async where => (await run(`SELECT COUNT(*)::int AS n FROM users WHERE google_id LIKE $1 AND ${where}`, [`${tag}-%`])).rows[0].n;
  assert.deepEqual([await seen('is_active'), await seen(`email LIKE 'renamed%'`), await seen(`email LIKE 'former-%'`)], [405, 20, 10]);

  const second = await google.syncUsers(directoryOf(list), null, { turnOff: first.missing });
  assert.deepEqual([second.problem, second.missing, await seen('is_active')], [null, 0, 300]);
});

test('Google: one bad group is skipped, and the others get their members', options, async () => {
  const ann = await add('ann', { google: `${tag}-1` });
  const { count, problem } = await google.syncGroups({
    groups:  { list: async () => ({ data: { groups: [{ name: 'x'.repeat(300), email: at('bad') }, { name: 'Robotics', email: at('robotics') }] } }) },
    members: { list: async () => ({ data: { members: [{ email: at('ann') }] } }) },
  }, null);
  assert.equal(count, 2);
  assert.match(problem, /1 record needs a look\. The group bad\..* was skipped: value too long/);
  const { rows } = await run('SELECT g.google_group_email FROM group_members m JOIN groups g ON g.id = m.group_id WHERE m.user_id = $1', [ann]);
  assert.deepEqual(rows.map(r => r.google_group_email), [at('robotics')]);
});

test('Google Classroom: a changed address keeps the account, and a bad one only skips that person', options, async () => {
  const ann = await add('ann', { google: `${tag}-1` });
  const student = (id, name) => ({ profile: { id: `${tag}-${id}`, emailAddress: at(name), name: { fullName: name } } });
  require('googleapis').google.classroom = () => ({ courses: {
    list: async () => ({ data: { courses: [{ id: tag, name: 'Art' }] } }),
    teachers: { list: async () => ({ data: {} }) },
    students: { list: async () => ({ data: { students: [student(2, 'x'.repeat(300)), student(1, 'ann.new'), student(3, 'ben')] } }) },
  } });
  await assert.rejects(classroom.syncClassroom(null), /1 record needs a look/);
  assert.equal((await get(ann)).email, at('ann.new'));
  const { rows } = await run('SELECT u.email FROM class_members m JOIN users u ON u.id = m.student_id JOIN classes c ON c.id = m.class_id WHERE c.google_classroom_id = $1 ORDER BY 1', [tag]);
  assert.deepEqual(rows.map(r => r.email), [at('ann.new'), at('ben')]);
});

test('OneRoster: follows the person, leaves Google addresses alone, and keeps siblings apart', options, async () => {
  const axios = require('axios');
  const real = { get: axios.get, post: axios.post };
  const person = (id, name) => ({ sourcedId: `${tag}-${id}`, email: name && at(name), givenName: id, role: 'student' });
  const users = [person('ann', 'ann.new'), person('bea', 'bea.other'), person('sib1', 'family'), person('sib2', 'family'), person('none', null), person('cal', 'cal')];
  axios.post = async () => ({ data: { access_token: 't' } });
  axios.get  = async url => ({ data: url.endsWith('/users') ? { users } : { orgs: [] } });
  try {
    source = (await run(`INSERT INTO oneroster_sources (name, base_url, client_id, client_secret) VALUES ($1, 'https://sis.example.test', 'a', 'b') RETURNING id`, [tag])).rows[0].id;
    const ann = await add('ann', { roster: `${tag}-ann` });
    const bea = await add('bea', { roster: `${tag}-bea`, google: `${tag}-2` });
    const cal = await add('cal', { google: `${tag}-3` });
    await oneRoster.syncOneRoster(source);
    assert.equal((await get(ann)).email, at('ann.new'));
    assert.equal((await get(bea)).email, at('bea'));
    assert.equal((await get(cal)).roster, `${tag}-cal`);
    assert.equal((await get(await idOf(at('family')))).roster, `${tag}-sib1`);
    const { rows: [{ last_error }] } = await run('SELECT last_error FROM oneroster_sources WHERE id = $1', [source]);
    assert.match(last_error, /2 records need a look.*belongs to more than one person.*sib2 was skipped.*none has no email/);
  } finally { Object.assign(axios, real); }
});

test('OneRoster: turns off deleted students, but never staff, Google accounts, hand-added students or a big part of the school', options, async () => {
  const axios = require('axios');
  const real = { get: axios.get, post: axios.post };
  const person = (id, extra) => ({ sourcedId: `${tag}-${id}`, email: at(id), givenName: id, role: 'student', ...extra });
  const gone = { status: 'tobedeleted' };
  let users, enrollments = [];
  axios.post = async () => ({ data: { access_token: 't' } });
  axios.get  = async url => ({ data: { [url.split('/').pop()]: { users, enrollments, classes: [{ sourcedId: `${tag}-art`, title: 'Art' }] }[url.split('/').pop()] || [] } });
  const active = async id => (await get(await idOf(at(id)))).is_active;
  try {
    source = (await run(`INSERT INTO oneroster_sources (name, base_url, client_id, client_secret) VALUES ($1, 'https://sis.example.test', 'a', 'b') RETURNING id`, [tag])).rows[0].id;
    const ids = ['left', 'google', 'byhand', 'tina', 'stays'];
    users = ids.map(id => person(id, id === 'tina' && { role: 'teacher' }));
    enrollments = [['stays', 'student'], ['tina', 'administrator']].map(([id, role]) => ({ class: { sourcedId: `${tag}-art` }, user: { sourcedId: `${tag}-${id}` }, role }));
    await oneRoster.syncOneRoster(source);
    const members = async () => (await run('SELECT u.email FROM class_members m JOIN classes c ON c.id = m.class_id JOIN users u ON u.id = m.student_id WHERE c.oneroster_sourced_id = $1', [`${tag}-art`])).rows.map(r => r.email);
    assert.deepEqual(await members(), [at('stays')], 'an administrator is not a student of the class');

    await run('UPDATE users SET google_id = $2 WHERE email = $1', [at('google'), `${tag}-9`]);
    await run(`INSERT INTO class_members (class_id, student_id, sync_source) SELECT id, $2, 'manual' FROM classes WHERE oneroster_sourced_id = $1`, [`${tag}-art`, await idOf(at('byhand'))]);
    users = [...ids.slice(0, 4).map(id => person(id, { ...gone, ...(id === 'tina' && { role: 'teacher' }) })), person('stays'), person('never', gone)];
    await oneRoster.syncOneRoster(source);
    assert.deepEqual(await Promise.all(ids.map(active)), [false, true, true, true, true]);
    assert.equal(await idOf(at('never')), undefined, 'no new account for someone deleted');

    users = [...Array(30).keys()].map(i => person(`many${i}`));
    await oneRoster.syncOneRoster(source);
    users = users.map(u => ({ ...u, ...gone }));
    await run(`UPDATE users SET is_active = false WHERE role = 'student' AND oneroster_sourced_id IS NOT NULL AND oneroster_sourced_id NOT LIKE $1`, [`${tag}-%`]);
    await oneRoster.syncOneRoster(source);
    assert.equal(await active('many3'), true);
    assert.match((await run('SELECT last_error FROM oneroster_sources WHERE id = $1', [source])).rows[0].last_error, /^30 of \d+ students are marked as deleted|30 of \d+ students are marked as deleted/);
  } finally { Object.assign(axios, real); }
});

test('a Chromebook whose student has a new address still signs in', options, async () => {
  const [ann, kim] = [await add('ann', { google: `${tag}-1` }), await add('kim')];
  const realFetch = globalThis.fetch;
  let who;
  const app = require('express')();
  app.use(require('express').json());
  // The route keeps the query function it was loaded with, which asks pool.query.
  app.use(require('../src/routes/extension'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  const { google } = require('../src/config');
  const clientBefore = google.clientId;
  google.clientId = '1-test.apps.googleusercontent.com';
  globalThis.fetch = async (url, ...rest) => (new URL(url).hostname.endsWith('.googleapis.com')
    ? { ok: true, json: async () => ({ aud: google.clientId, sub: who[0], email: at(who[1]), email_verified: true, name: who[1] }) } : realFetch(url, ...rest));
  const signIn = async (...w) => {
    who = w;
    const res = await fetch(`http://127.0.0.1:${server.address().port}/auth`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"access_token":"t"}' });
    return (await res.json()).user?.id;
  };
  try {
    assert.equal(await signIn(`${tag}-1`, 'ann.new'), ann);
    assert.equal(await signIn(`${tag}-9`, 'kim'), kim);
    assert.equal((await get(ann)).email, at('ann.new'));
  } finally { globalThis.fetch = realFetch; google.clientId = clientBefore; server.close(); }
});
