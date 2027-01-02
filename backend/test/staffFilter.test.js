// The staff filter: where and for whom it blocks, asking for a site, and that it
// keeps no names or sites. Needs the migrated test database and Redis.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const skip = !HAS_DB && 'needs DATABASE_URL';

const tag = `f${Date.now().toString(36)}`;
const adult = `${tag}-adult.example`, listed = `${tag}-listed.example`, free = `${tag}-free.example`;
const AWAY = '203.0.113.50', AT_SCHOOL = '10.77.0.5';
let query, server, app, staffFilter, had, subnet;
const people = {};
let ip = AWAY;

const call = async (who, method, route, body) => {
  const token = require('jsonwebtoken').sign({ userId: people[who], role: who === 'pupil' ? 'student' : who }, require('../src/config').jwt.secret);
  const res = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, body: res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null };
};
const policy = async (who, query = '?school_device=1') => (await call(who, 'GET', `/users/me/effective-policy${query}`)).body;
const opens  = async (who, host) => !(await call(who, 'POST', '/extension/may-open', { url: `https://${host}/` })).body.blocked;

before(async () => {
  if (!HAS_DB) return;
  ({ query } = require('../src/db'));
  staffFilter = require('../src/services/staffFilter');
  const express = require('express');
  app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/extension', require('../src/routes/extension'));
  app.use('/users', require('../src/routes/users'));
  app.use('/staff-filter', require('../src/routes/staffFilter'));
  app.use('/unblock-requests', require('../src/routes/unblockRequests'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  for (const [who, role] of [['pupil', 'student'], ['staff', 'staff'], ['teacher', 'teacher'], ['superadmin', 'superadmin']]) {
    people[who] = (await query('INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id', [`${tag}.${who}@example.org`, `${tag} ${who}`, role])).rows[0].id;
  }
  await require('../src/redis').hset('classguard:domain:category', adult, 'adult');
  ({ rows: [had] } = await query(`SELECT value FROM settings WHERE key = 'staff_filter'`));
  await query(`DELETE FROM settings WHERE key = 'staff_filter'`);
  subnet = (await query(`INSERT INTO ipam_subnets (subnet) VALUES ('10.77.0.0/24') RETURNING id`)).rows[0].id;
});
after(async () => {
  if (!HAS_DB) return;
  const ids = Object.values(people);
  await query('DELETE FROM staff_filter_sites WHERE host LIKE $1', [`${tag}%`]);
  await require('../src/redis').hdel('classguard:domain:category', adult);
  await query('DELETE FROM ipam_subnets WHERE id = $1', [subnet]);
  await query(`DELETE FROM settings WHERE key = 'staff_filter'`);
  if (had) await query(`INSERT INTO settings (key, value) VALUES ('staff_filter', $1)`, [had.value]);
  await query('DELETE FROM users WHERE id = ANY($1)', [ids]);
  server.close();
});

test('it is off at first, and then only works away from school on a school computer', { skip }, async () => {
  assert.equal((await policy('staff')).mode, 'open');
  assert.equal(await opens('staff', adult), true);

  await call('superadmin', 'POST', '/staff-filter/turn-on');
  for (const who of ['staff', 'teacher', 'superadmin']) {
    const got = await policy(who);
    assert.deepEqual([got.mode, got.staff, got.blockedCategories], ['standard', true, ['adult']], who);
  }
  assert.equal(await opens('staff', adult), false);
  assert.equal(await opens('staff', `www.${adult}`), false);
  assert.equal(await opens('staff', free), true);

  assert.equal((await policy('staff', '')).mode, 'open', 'a computer of their own');
  ip = AT_SCHOOL;
  assert.equal((await policy('staff')).mode, 'open', 'at school');
  assert.equal(await opens('staff', adult), true, 'at school');
  ip = AWAY;
  assert.notEqual((await policy('pupil')).staff, true, 'students keep their own policy');
});

test('sites can be blocked or kept open for all staff, and adult can\'t be left out', { skip }, async () => {
  await call('superadmin', 'POST', '/staff-filter/sites', { domain: listed, action: 'block' });
  assert.equal(await opens('staff', listed), false);
  assert.ok((await policy('staff')).resolvedDenyDomains.includes(listed));
  await call('superadmin', 'POST', '/staff-filter/sites', { domain: adult, action: 'allow' });
  assert.equal(await opens('staff', adult), true);
  const { body: { sites } } = await call('superadmin', 'GET', '/staff-filter');
  await call('superadmin', 'DELETE', `/staff-filter/sites/${sites.find(s => s.host === adult).id}`);
  assert.equal(await opens('staff', adult), false);
  const { body } = await call('superadmin', 'PUT', '/staff-filter/categories', { categories: [] });
  assert.deepEqual(body.categories.filter(c => c.blocked).map(c => c.slug), ['adult']);
  assert.equal((await call('superadmin', 'PUT', '/staff-filter/categories', { categories: ['nothing'] })).status, 400);
});

test('a block only adds one to the day', { skip }, async () => {
  const total = async () => (await call('superadmin', 'GET', '/staff-filter')).body.blocked_30_days;
  const was = await total();
  assert.deepEqual((await call('staff', 'POST', '/extension/staff-blocked', { url: `https://${adult}/` })).body, { stillBlocked: true });
  assert.deepEqual((await call('staff', 'POST', '/extension/staff-blocked', { url: `https://${free}/` })).body, { stillBlocked: false });
  assert.equal(await total(), was + 1);
  const { rows } = await query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'staff_filter_days' ORDER BY 1`);
  assert.deepEqual(rows.map(r => r.column_name), ['blocked', 'day'], 'no name and no site, as staff were told');
});

test('someone asks for a site, and it opens only for them and for a while', { skip }, async () => {
  const ask = (who, domain) => call(who, 'POST', '/extension/staff-request', { domain, reason: 'Health class' });
  assert.equal((await ask('pupil', adult)).status, 403);
  assert.equal((await ask('staff', adult)).status, 201);
  assert.equal((await ask('staff', adult)).status, 409, 'once is enough');

  assert.equal((await call('teacher', 'GET', '/staff-filter/requests')).status, 403);
  assert.equal((await call('teacher', 'GET', '/staff-filter')).status, 403);
  const { body: { requests } } = await call('superadmin', 'GET', '/staff-filter/requests');
  const { id } = requests.find(r => r.name === `${tag} staff`);
  const answer = body => call('superadmin', 'PATCH', `/staff-filter/requests/${id}`, body);
  assert.equal((await answer({ status: 'approved', duration: 'forever' })).status, 400, 'it always ends');
  assert.equal((await answer({ status: 'approved', duration: '1h', message: 'Good luck' })).status, 200);
  assert.equal((await answer({ status: 'denied' })).status, 409);
  assert.equal(await opens('staff', adult), true);
  assert.equal(await opens('teacher', adult), false, 'only for who asked');

  const [told] = await staffFilter.answersFor(people.staff);
  assert.deepEqual([told.open, told.message, told.domain], [true, 'Good luck', adult]);
  await call('staff', 'POST', '/unblock-requests/answers/seen', { ids: [told.id] });
  assert.deepEqual(await staffFilter.answersFor(people.staff), []);

  await call('superadmin', 'DELETE', `/staff-filter/requests/${id}/open`);
  assert.equal(await opens('staff', adult), false);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM unblock_requests WHERE student_id = ANY($1)', [Object.values(people)])).rows[0].n, 0, 'not among the requests of students');
});

test('Passive Mode stops it', { skip }, async () => {
  const redis = require('../src/redis');
  const was = await redis.get('classguard:dry-run');
  await redis.set('classguard:dry-run', JSON.stringify({ active: true, passive: true }));
  try {
    assert.equal((await policy('staff')).mode, 'open');
    assert.equal(await opens('staff', adult), true);
  } finally {
    await (was ? redis.set('classguard:dry-run', was) : redis.del('classguard:dry-run'));
  }
});

test('the files that mark a school computer', { skip }, async () => {
  const before = (await query(`SELECT value FROM settings WHERE key = 'extension_key_id'`)).rows[0];
  await query(`INSERT INTO settings (key, value) VALUES ('extension_key_id', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, ['abcdefghijklmnopabcdefghijklmnop']);
  try {
    const mac = await call('superadmin', 'GET', '/staff-filter/school-computer/mac');
    assert.match(mac.text, /com\.google\.Chrome\.extensions\.[a-p]{32}<[\s\S]*<key>schoolDevice<\/key><true\/>/);
    const windows = await call('superadmin', 'GET', '/staff-filter/school-computer/windows');
    assert.match(windows.text, /3rdparty\\extensions\\[a-p]{32}\\policy\]\r\n"schoolDevice"=dword:00000001/);
    assert.equal((await call('superadmin', 'GET', '/staff-filter/school-computer/other')).status, 404);
  } finally {
    await query(`DELETE FROM settings WHERE key = 'extension_key_id'`);
    if (before) await query(`INSERT INTO settings (key, value) VALUES ('extension_key_id', $1)`, [before.value]);
  }
});
