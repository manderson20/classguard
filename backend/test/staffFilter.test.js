// Staff policies: whom and where they reach, asking for a site, and that no names or
// sites are kept. Needs the migrated test database and Redis.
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
let query, server, app, staffFilter, subnet, turn, saved;
const policies = {};
const OU = `/${tag}`;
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
  app.use('/staff-requests', require('../src/routes/staffRequests'));
  app.use('/policies', require('../src/routes/policies'));
  app.use('/unblock-requests', require('../src/routes/unblockRequests'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  for (const [who, role] of [['pupil', 'student'], ['staff', 'staff'], ['teacher', 'teacher'], ['superadmin', 'superadmin']]) {
    people[who] = (await query('INSERT INTO users (email, full_name, role, google_ou) VALUES ($1, $2, $3, $4) RETURNING id', [`${tag}.${who}@example.org`, `${tag} ${who}`, role, who === 'teacher' ? `${OU}/Teachers` : OU])).rows[0].id;
  }
  await require('../src/redis').hset('classguard:domain:category', adult, 'adult');
  // The tests that switch inheritance share one database, so they take turns.
  turn = await require('../src/db').pool.connect();
  await turn.query(`SELECT pg_advisory_lock(hashtext('test:policy_inheritance'))`);
  saved = (await query(`SELECT key, value FROM settings WHERE key IN ('default_policy_id', 'policy_inheritance')`)).rows;
  await query(`DELETE FROM settings WHERE key IN ('default_policy_id', 'policy_inheritance')`);
  subnet = (await query(`INSERT INTO ipam_subnets (subnet) VALUES ('10.77.0.0/24') RETURNING id`)).rows[0].id;
});
after(async () => {
  if (!HAS_DB) return;
  const ids = Object.values(people);
  await require('../src/redis').hdel('classguard:domain:category', adult);
  await query('DELETE FROM ipam_subnets WHERE id = $1', [subnet]);
  await query(`DELETE FROM settings WHERE key IN ('default_policy_id', 'policy_inheritance')`);
  for (const { key, value } of saved) await query('INSERT INTO settings (key, value) VALUES ($1, $2)', [key, value]);
  await query('DELETE FROM policies WHERE name LIKE $1', [`${tag}%`]);
  await require('../src/services/policyResolver').invalidateAllPolicies();
  await turn.query(`SELECT pg_advisory_unlock(hashtext('test:policy_inheritance'))`);
  turn.release();
  await query('DELETE FROM audit_log WHERE actor_id = ANY($1)', [ids]);
  await query('DELETE FROM users WHERE id = ANY($1)', [ids]);
  server.close();
});

const admin = (method, route, body) => call('superadmin', method, route, body);
const make = async (name, more = {}) => { policies[name] = (await admin('POST', '/policies', { name: `${tag} ${name}`, ...more })).body.id; };
const apply = (name, ou, location = 'any') => admin('POST', `/policies/${policies[name]}/assignments`, { target_type: 'ou', target_ou: ou, location });
const rule = (name, domain, rule_type) => admin('POST', `/policies/${policies[name]}/rules`, { domain, rule_type });

test('a policy for students never reaches staff, and one for staff only them', { skip }, async () => {
  await make('students');
  await rule('students', listed, 'deny');
  await apply('students', OU);
  assert.equal((await policy('staff')).mode, 'open', 'no staff policy, no filter');
  assert.ok((await policy('pupil')).resolvedDenyDomains.includes(listed));

  await make('staff', { for_staff: true });
  await rule('staff', free, 'deny');
  assert.equal((await apply('staff', OU, 'off_campus')).body.target_type, 'staff_ou');
  for (const who of ['staff', 'teacher', 'superadmin']) {
    const got = await policy(who);
    assert.deepEqual([got.mode, got.staff, got.resolvedDenyDomains.filter(d => d.startsWith(tag))], ['standard', true, [free]], who);
  }
  assert.ok(!(await policy('pupil')).resolvedDenyDomains.includes(free), 'on the same OU as the students\' policy');
  assert.equal(await opens('staff', adult), false, 'always-blocked categories count for staff too');
  assert.equal(await opens('staff', listed), true);
  assert.equal(await opens('staff', free), false);

  assert.equal((await policy('staff', '')).mode, 'open', 'a computer of their own');
  ip = AT_SCHOOL;
  assert.equal((await policy('staff')).mode, 'open', 'this one is only for away from school');
  ip = AWAY;
  await rule('staff', free, 'allow');
  assert.equal(await opens('staff', free), true);
});

test('a staff policy only goes on OUs, and can become one for students', { skip }, async () => {
  const at = `/policies/${policies.staff}`;
  for (const body of [{ target_type: 'group', target_id: people.staff }, { target_type: 'student', target_id: people.pupil }, { target_type: 'subnet', target_subnet: '10.77.0.0/24' }]) {
    assert.equal((await admin('POST', `${at}/assignments`, body)).status, 400, body.target_type);
  }
  assert.equal((await admin('PATCH', at, { is_default: true })).status, 400);
  assert.equal((await admin('PATCH', at, { is_network_policy: true })).status, 400);
  assert.equal((await admin('PATCH', at, { for_staff: false })).status, 200);
  assert.equal((await policy('staff')).mode, 'open');
  await apply('students', OU, 'off_campus'); // takes the place
  const other = (await admin('PATCH', at, { for_staff: true })).status;
  assert.equal(other, 200);
  await apply('staff', OU, 'off_campus');
  assert.equal((await policy('staff')).mode, 'standard');
  await make('other', { for_staff: false });
  await apply('other', `${OU}/Teachers`);
  await make('teachers', { for_staff: true });
  await apply('teachers', `${OU}/Teachers`);
  const clash = await admin('PATCH', `/policies/${policies.other}`, { for_staff: true });
  assert.equal(clash.status, 400);
  assert.match(clash.body.error, /already has another policy for staff/);
  assert.equal((await policy('teacher')).name, `${tag} teachers`, 'the closest one counts while policies don\'t inherit');
});

test('with inheritance on, staff get the District policy and every staff policy above them', { skip }, async () => {
  const district = `${tag}-district.example`;
  await make('district');
  await rule('district', district, 'deny');
  await admin('PATCH', `/policies/${policies.district}`, { is_default: true });
  assert.equal(await opens('teacher', district), true);
  const preview = (await admin('GET', '/policies/inheritance')).body.groups.filter(g => g.staff && g.policy?.startsWith(tag));
  assert.ok(preview.some(g => g.policy === `${tag} teachers` && g.changes.sites_blocked.list.some(s => s.host === district)), 'the preview says so first');
  await admin('PUT', '/policies/inheritance', { on: true });
  try {
    await rule('teachers', district, 'allow');
    await rule('staff', `up-${free}`, 'deny');
    const got = await policy('teacher');
    assert.ok(got.resolvedDenyDomains.includes(district) && got.resolvedDenyDomains.includes(`up-${free}`));
    assert.ok(!got.resolvedDenyDomains.includes(listed), 'nothing from the students');
    assert.equal(await opens('teacher', district), false, 'District blocks are final');
    assert.ok(!(await policy('pupil')).resolvedDenyDomains.includes(`up-${free}`));

    const shown = (await admin('GET', `/policies/map/ou?path=${encodeURIComponent(`${OU}/Teachers`)}&place=off_campus&for=staff`)).body;
    assert.deepEqual(shown.levels.map(l => l.name), ['district', 'staff', 'teachers'].map(n => `${tag} ${n}`));
    assert.equal(shown.sites.find(s => s.host === district).from, 0);
    const node = (await admin('GET', '/policies/map')).body.ous.find(o => o.path === OU);
    assert.deepEqual([node.students, node.staff, node.policies.filter(p => p.for_staff).length], [1, 3, 1]);
    const own = (await admin('GET', `/policies/map/policy/${policies.teachers}`)).body;
    assert.deepEqual([own.for_staff, own.students, own.start], [true, 1, 1], 'the other one is only for away from school');
  } finally {
    await admin('PUT', '/policies/inheritance', { on: false });
  }
});

test('a block only adds one to the day', { skip }, async () => {
  const total = async () => (await call('superadmin', 'GET', '/staff-requests')).body.blocked_30_days;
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

  assert.equal((await call('teacher', 'GET', '/staff-requests')).status, 403);
  const { body: { requests } } = await call('superadmin', 'GET', '/staff-requests');
  const { id } = requests.find(r => r.name === `${tag} staff`);
  const answer = body => call('superadmin', 'PATCH', `/staff-requests/${id}`, body);
  assert.equal((await answer({ status: 'approved', duration: 'forever' })).status, 400, 'it always ends');
  assert.equal((await answer({ status: 'approved', duration: '1h', message: 'Good luck' })).status, 200);
  assert.equal((await answer({ status: 'denied' })).status, 409);
  assert.equal(await opens('staff', adult), true);
  assert.equal(await opens('teacher', adult), false, 'only for who asked');

  const [told] = await staffFilter.answersFor(people.staff);
  assert.deepEqual([told.open, told.message, told.domain], [true, 'Good luck', adult]);
  await call('staff', 'POST', '/unblock-requests/answers/seen', { ids: [told.id] });
  assert.deepEqual(await staffFilter.answersFor(people.staff), []);

  await call('superadmin', 'DELETE', `/staff-requests/${id}/open`);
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
    const mac = await call('superadmin', 'GET', '/extension/school-computer/mac');
    assert.match(mac.text, /com\.google\.Chrome\.extensions\.[a-p]{32}<[\s\S]*<key>schoolDevice<\/key><true\/>/);
    const windows = await call('superadmin', 'GET', '/extension/school-computer/windows');
    assert.match(windows.text, /3rdparty\\extensions\\[a-p]{32}\\policy\]\r\n"schoolDevice"=dword:00000001/);
    assert.equal((await call('superadmin', 'GET', '/extension/school-computer/other')).status, 404);
  } finally {
    await query(`DELETE FROM settings WHERE key = 'extension_key_id'`);
    if (before) await query(`INSERT INTO settings (key, value) VALUES ('extension_key_id', $1)`, [before.value]);
  }
});

test('a policy for staff works in every app on their Mac, and no site is written down', { skip }, async () => {
  const { answer } = require('../src/services/macSiteFilter');
  const redis = require('../src/redis');
  const config = { site_filter: true, gate_administrators: false, server_url: null };
  const user = (await query(`INSERT INTO users (email, full_name, role, google_ou) VALUES ($1, $1, 'staff', $2) RETURNING id, email`, [`${tag}.mac@example.org`, `${OU}/Mac`])).rows[0];
  people.mac = user.id;
  const games = `${tag}games.example`;
  let n = 0;
  // A new serial number each time, because a Mac's rules are remembered for 5 seconds.
  const serials = [];
  const ask = async (host, appId = 'com.apple.Safari', serial = null) => {
    const own = serial || `${tag}-${n += 1}`.toUpperCase();
    if (!serial) {
      serials.push(own);
      await query(`INSERT INTO integration_devices (source, external_id, serial_number, assigned_email) VALUES ('mosyle', $1, $1, $2)`, [own, user.email]);
    }
    return { serial: own, ...await answer({ serial: own, host, app: appId, ip: AWAY, config }) };
  };
  const counted = async () => (await query('SELECT COALESCE(SUM(blocked), 0)::int AS n FROM staff_filter_days')).rows[0].n;
  try {
    await make('mac students');
    await rule('mac students', games, 'deny');
    await apply('mac students', `${OU}/Mac`);
    await admin('DELETE', `/policies/${policies.staff}`);
    assert.equal((await ask(games)).on, false, 'a policy for students doesn\'t reach their Mac');

    await make('mac staff', { for_staff: true });
    await rule('mac staff', games, 'deny');
    await apply('mac staff', `${OU}/Mac`);
    const before = await counted();
    const first = await ask(games);
    assert.deepEqual([first.on, first.blocked, first.administrators], [true, true, true]);
    await ask(games, 'com.apple.Safari', first.serial);
    assert.equal((await ask(`cdn.${games}`, 'com.apple.Safari', first.serial)).blocked, true);
    for (const other of ['com.google.Chrome.helper', 'com.microsoft.Word']) assert.equal((await ask(games, other, first.serial)).blocked, true, other);
    await new Promise(done => { setTimeout(done, 150); });
    assert.equal(await counted(), before + 1, 'once, not for parts of a page, other apps or Chrome');
    assert.equal((await ask(free, 'com.apple.Safari', first.serial)).blocked, false);
    assert.equal((await ask(adult)).blocked, true);

    const log = await redis.xrevrange('classguard:dns-log', '+', '-', 'COUNT', 500);
    assert.ok(!JSON.stringify(log).includes(tag), 'not in the DNS log');
    assert.deepEqual(await redis.keys(`*${first.serial}*`), []);

    await query(`INSERT INTO staff_site_requests (user_id, host, status, open_until) VALUES ($1, $2, 'approved', NOW() + INTERVAL '1 hour')`, [user.id, games]);
    const opened = await ask(games);
    assert.equal(opened.blocked, false, 'opened for this person');
    assert.notEqual(opened.rev, first.rev, 'so the Mac asks again');
    assert.equal((await answer({ serial: first.serial, host: games, app: null, ip: AWAY, config: { ...config, site_filter: false } })).on, false);
  } finally {
    await query('DELETE FROM integration_devices WHERE external_id = ANY($1)', [serials]);
  }
});
