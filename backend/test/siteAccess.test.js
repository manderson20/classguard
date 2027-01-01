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
    assert.deepEqual([during.mode, during.siteAccess], ['lesson', undefined]);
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
