// Approving an unblock request opens the site for the people chosen. Uses the
// migrated test database and Redis that CI provides.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

test('an approved site opens for the people chosen, for as long as chosen', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const { resolvePolicy } = require('../src/services/policyResolver');
  const tag = `open${Date.now().toString(36)}`;
  const app = express();
  app.use(express.json());
  app.use('/unblock-requests', require('../src/routes/unblockRequests'));
  app.use('/override-codes', require('../src/routes/overrideCodes'));
  const server = http.createServer(app);
  await new Promise(done => server.listen(0, '127.0.0.1', done));

  const user = async (name, role) => {
    const { rows: [u] } = await query(
      `INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, $3, $4) RETURNING id`, [`${tag}-${name}`, `${name}-${tag}@s.example`, `${name} ${tag}`, role]);
    return { id: u.id, token: jwt.sign({ userId: u.id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const call = async (who, method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/unblock-requests${path}`, {
      method, body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(who && { Authorization: `Bearer ${who.token}` }) },
    });
    return { status: res.status, body: await res.json() };
  };
  const opened = async who => ((await resolvePolicy(who.id)).siteAccess || []).map(s => s.host);
  const site = `maps-${tag}.example`;
  const adult = `adult-${tag}.example`;

  const [student, classmate, outsider, teacher, admin] = await Promise.all([
    user('student', 'student'), user('classmate', 'student'), user('outsider', 'student'), user('teacher', 'teacher'), user('admin', 'admin')]);
  const { rows: [cls] } = await query('INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [`Geography ${tag}`, teacher.id]);
  const ask = async domain => (await call(student, 'POST', '', { domain, reason: 'Homework' })).body.id;
  try {
    await query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2), ($1, $3)', [cls.id, student.id, classmate.id]);
    const first = await ask(site);
    const yes = { status: 'approved', target: 'student', target_id: student.id, duration: '1h' };

    // Only people who may, and only with a complete choice
    for (const who of [student, teacher]) {
      assert.equal((await call(who, 'PATCH', `/${first}`, yes)).status, 403);
      assert.equal((await call(who, 'GET', '/targets?target=student&search=a')).status, 403);
      assert.equal((await call(who, 'GET', '/open')).status, 403);
    }
    assert.equal((await call(admin, 'PATCH', `/${first}`, { status: 'approved' })).status, 400);
    assert.equal((await call(admin, 'PATCH', `/${first}`, { ...yes, duration: '99y' })).status, 400);
    assert.deepEqual(await opened(student), [], 'the policy is cached here, so approving has to clear it');

    // One student
    assert.equal((await call(admin, 'PATCH', `/${first}`, yes)).status, 200);
    assert.equal((await call(admin, 'PATCH', `/${first}`, yes)).status, 409);
    assert.deepEqual([await opened(student), await opened(classmate)], [[site], []]);
    assert.ok((await resolvePolicy(student.id)).resolvedAllowDomains.includes(site), 'the extension reads the allow list');

    // The whole class, until the end of the day
    const forClass = await ask(site);
    assert.equal((await call(admin, 'PATCH', `/${forClass}`, { ...yes, target: 'class', target_id: cls.id, duration: 'today' })).status, 200);
    assert.deepEqual([await opened(classmate), await opened(outsider)], [[site], []]);

    // Focus lessons still decide what is open during them
    const { rows: [lesson] } = await query(
      `INSERT INTO lesson_sessions (class_id, teacher_id, is_active, restriction_mode) VALUES ($1, $2, true, 'focus') RETURNING id`, [cls.id, teacher.id]);
    await require('../src/services/policyResolver').invalidatePolicy(student.id);
    const during = await resolvePolicy(student.id);
    assert.deepEqual([during.mode, during.resolvedAllowDomains.includes(site)], ['lesson', false]);
    await query('DELETE FROM lesson_sessions WHERE id = $1', [lesson.id]);
    await require('../src/services/policyResolver').invalidatePolicy(student.id);

    // Closing one early, and one that ran out
    const mine = (await call(admin, 'GET', '/open')).body.filter(s => s.host === site);
    assert.deepEqual(mine.map(s => s.target).sort(), ['class', 'person']);
    const classRow = mine.find(s => s.target === 'class');
    assert.equal((await call(teacher, 'DELETE', `/open/${classRow.id}`)).status, 403);
    assert.equal((await call(admin, 'DELETE', `/open/${classRow.id}`)).status, 200);
    assert.deepEqual([await opened(student), await opened(classmate)], [[site], []]);
    await query(`UPDATE site_access SET expires_at = NOW() + INTERVAL '1 second' WHERE host = $1`, [site]);
    await require('../src/services/policyResolver').invalidatePolicy(student.id);
    assert.deepEqual(await opened(student), [site]);
    await new Promise(done => setTimeout(done, 2100));
    assert.deepEqual(await opened(student), [], 'the cached policy ends with the site');

    // Categories blocked by law stay blocked, also for a page under the site
    await query(`INSERT INTO domain_categories (domain, category_id) SELECT $1, id FROM website_categories WHERE slug = 'adult'`, [adult]);
    const bad = await ask(`www2.${adult}`);
    assert.equal((await call(admin, 'PATCH', `/${bad}`, yes)).status, 403);
    const { rows: [still] } = await query('SELECT status FROM unblock_requests WHERE id = $1', [bad]);
    assert.equal(still.status, 'pending');
  } finally {
    server.close();
    await query('DELETE FROM unblock_requests WHERE domain LIKE $1', [`%${tag}%`]);
    await query('DELETE FROM domain_categories WHERE domain = $1', [adult]);
    await query('DELETE FROM classes WHERE id = $1', [cls.id]);
    await query('DELETE FROM users WHERE google_id LIKE $1', [`${tag}-%`]);
  }
});

test('an approved site opens for policies or the whole district', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const { resolvePolicy, resolveNetworkPolicy } = require('../src/services/policyResolver');
  const siteAccess = require('../src/services/siteAccess');
  const tag = `wide${Date.now().toString(36)}`;
  const app = express();
  app.use(express.json());
  app.use('/unblock-requests', require('../src/routes/unblockRequests'));
  const server = http.createServer(app);
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const one = async (sql, args) => (await query(sql, args)).rows[0].id;
  const user = (name, role, ou) => one(
    `INSERT INTO users (google_id, email, full_name, role, google_ou) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [`${tag}-${name}`, `${name}-${tag}@s.example`, `${name} ${tag}`, role, ou]);
  const call = async (id, role, method, path, body) => {
    const token = jwt.sign({ userId: id, role }, process.env.JWT_SECRET, { expiresIn: '5m' });
    const res = await fetch(`http://127.0.0.1:${server.address().port}/unblock-requests${path}`, {
      method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    });
    return { status: res.status, body: await res.json() };
  };
  const site = `atlas-${tag}.example`;
  const has = policy => (policy.siteAccess || []).some(s => s.host === site);
  const opened = async () => Promise.all([high, middle, traveller].map(async id => has(await resolvePolicy(id, 'on_campus'))));
  const policyIds = [];
  const policy = async name => { const id = await one('INSERT INTO policies (name) VALUES ($1) RETURNING id', [`${name} ${tag}`]); policyIds.push(id); return id; };

  const high      = await user('high', 'student', `/${tag}/High`);
  const middle    = await user('middle', 'student', `/${tag}/Middle`);
  const traveller = await user('traveller', 'student', `/${tag}/Middle`);
  const admin     = await user('admin', 'admin');
  const helper    = await user('helper', 'staff');
  const [highPolicy, middlePolicy, ownPolicy] = [await policy('High'), await policy('Middle'), await policy('Own')];
  const roleId = await one('INSERT INTO custom_roles (name) VALUES ($1) RETURNING id', [`Helper ${tag}`]);
  try {
    await query('INSERT INTO custom_role_permissions (role_id, permission_key) SELECT $1, unnest($2::text[])', [roleId, ['unblock_requests.view', 'unblock_requests.edit']]);
    await query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [helper, roleId]);
    await query(
      `INSERT INTO policy_assignments (policy_id, target_type, target_ou) VALUES ($1, 'ou', $2), ($3, 'ou', $4)`,
      [highPolicy, `/${tag}/High`, middlePolicy, `/${tag}/Middle`]);
    // Their own policy at school only, so they count for two policies.
    await query(`INSERT INTO policy_assignments (policy_id, target_type, target_id, location) VALUES ($1, 'student', $2, 'on_campus')`, [ownPolicy, traveller]);
    const ask = async () => (await call(high, 'student', 'POST', '', { domain: site, reason: 'Maps' })).body.id;

    // The policy of whoever asked comes first, with the right numbers
    const first = await ask();
    const list = (await call(admin, 'admin', 'GET', `/${first}/policies`)).body;
    assert.deepEqual([list[0].id, list.filter(p => p.suggested).length], [highPolicy, 1]);
    const students = id => list.find(p => p.id === id).students;
    assert.deepEqual([students(highPolicy), students(middlePolicy), students(ownPolicy)], [1, 2, 1]);
    const reach = async (target, ids = []) => (await call(admin, 'admin', 'GET', `/reach?target=${target}&ids=${ids}`));
    assert.equal((await reach('policy', [middlePolicy, ownPolicy])).body.students, 2, 'nobody counts twice');
    assert.ok((await reach('district')).body.students >= 3);
    assert.equal((await reach('policy')).status, 400);
    assert.equal((await reach('planet')).status, 400);

    // Needs Policies (Edit) too, and a reason
    const wide = { status: 'approved', target: 'policy', target_ids: [highPolicy, ownPolicy], duration: '4h', reason: 'Geography unit' };
    assert.equal((await call(helper, 'staff', 'GET', `/${first}/policies`)).status, 200);
    assert.equal((await call(helper, 'staff', 'PATCH', `/${first}`, wide)).status, 403);
    assert.equal((await call(helper, 'staff', 'PATCH', `/${first}`, { ...wide, target: 'district' })).status, 403);
    assert.equal((await call(admin, 'admin', 'PATCH', `/${first}`, { ...wide, reason: ' ' })).status, 400);
    assert.equal((await call(admin, 'admin', 'PATCH', `/${first}`, { ...wide, target: 'student' })).status, 400, 'one person at a time');
    assert.equal((await call(admin, 'admin', 'PATCH', `/${first}`, { ...wide, target_ids: [highPolicy, high] })).status, 404);

    // Two policies
    assert.deepEqual(await opened(), [false, false, false], 'cached now, so approving has to clear it');
    const done = await call(admin, 'admin', 'PATCH', `/${first}`, wide);
    assert.equal(done.status, 200);
    assert.match(done.body.review_note, /^Open for High .*, Own .* until .*\. Why: Geography unit$/);
    assert.equal(done.body.reviewed_by, admin);
    assert.deepEqual(await opened(), [true, false, true]);
    assert.equal(has(await resolvePolicy(traveller, 'off_campus')), false, 'on another policy at home');
    assert.equal(has(await resolveNetworkPolicy()), false);

    // Closing one of them needs the same permission
    const openNow = async () => (await call(admin, 'admin', 'GET', '/open')).body.filter(s => s.host === site);
    const highRow = (await openNow()).find(s => s.name.startsWith('High'));
    assert.deepEqual([highRow.target, highRow.reason], ['policy', 'Geography unit']);
    assert.equal((await call(helper, 'staff', 'DELETE', `/open/${highRow.id}`)).status, 403);
    assert.equal((await call(admin, 'admin', 'DELETE', `/open/${highRow.id}`)).status, 200);
    assert.deepEqual(await opened(), [false, false, true]);

    // The whole district, also for devices where nobody is signed in
    await redis.set('classguard:dns:network-policy', '{}');
    assert.equal((await call(admin, 'admin', 'PATCH', `/${await ask()}`, { status: 'approved', target: 'district', duration: 'forever', reason: 'For all' })).status, 200);
    assert.deepEqual(await opened(), [true, true, true]);
    assert.equal(has(await resolveNetworkPolicy()), true);
    assert.equal(await redis.get('classguard:dns:network-policy'), null, 'DNS asks again');
    const districtRow = (await openNow()).find(s => s.target === 'district');
    assert.equal(districtRow.expires_at, null);

    // Again for the district: still one entry
    assert.equal((await call(admin, 'admin', 'PATCH', `/${await ask()}`, { status: 'approved', target: 'district', duration: '1h', reason: 'Again' })).status, 200);
    assert.deepEqual((await openNow()).filter(s => s.target === 'district').map(s => s.expires_at), [null], 'keeps the later end');
    assert.equal((await call(admin, 'admin', 'DELETE', `/open/${districtRow.id}`)).status, 200);
    assert.equal(has(await resolveNetworkPolicy()), false);

    // A category schools must block stays closed
    const adult = `adult-${tag}.example`;
    await query(`INSERT INTO domain_categories (domain, category_id) SELECT $1, id FROM website_categories WHERE slug = 'adult'`, [adult]);
    const { body: { id: bad } } = await call(high, 'student', 'POST', '', { domain: adult });
    assert.equal((await call(admin, 'admin', 'PATCH', `/${bad}`, { status: 'approved', target: 'district', duration: '1h', reason: 'No' })).status, 403);
    assert.equal((await query('SELECT status FROM unblock_requests WHERE id = $1', [bad])).rows[0].status, 'pending');
  } finally {
    server.close();
    await query('DELETE FROM site_access WHERE host = $1', [site]);
    await query('DELETE FROM unblock_requests WHERE domain LIKE $1', [`%${tag}%`]);
    await query('DELETE FROM domain_categories WHERE domain LIKE $1', [`%${tag}%`]);
    await query('DELETE FROM policies WHERE id = ANY($1)', [policyIds]);
    await query('DELETE FROM user_roles WHERE role_id = $1', [roleId]);
    await query('DELETE FROM custom_roles WHERE id = $1', [roleId]);
    await query('DELETE FROM users WHERE google_id LIKE $1', [`${tag}-%`]);
    await siteAccess.prune();
    await require('../src/services/policyResolver').invalidateNetworkPolicy();
  }
});
