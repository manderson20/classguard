// Who still sees blurred pictures, and how it is asked for and approved. Uses
// the migrated test database and Redis that CI provides.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

test('a class sees its site, others don’t, and only the right people decide', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const { imageCheckFor, recordImageHit } = require('../src/services/siteReview');
  const tag = `pic${Date.now().toString(36)}`;
  const app = express();
  app.use(express.json());
  app.use('/unblock-requests', require('../src/routes/unblockRequests'));
  app.use('/override-codes', require('../src/routes/overrideCodes'));
  app.use('/picture-exceptions', require('../src/routes/pictureExceptions'));
  const server = http.createServer(app);
  await new Promise(done => server.listen(0, '127.0.0.1', done));

  const user = async (name, role) => {
    const { rows: [u] } = await query(
      `INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, $3, $4) RETURNING id`, [`${tag}-${name}`, `${name}-${tag}@s.example`, `${name} ${tag}`, role]);
    return { id: u.id, token: jwt.sign({ userId: u.id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const call = async (who, method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(who && { Authorization: `Bearer ${who.token}` }) },
    });
    return { status: res.status, body: await res.json() };
  };
  const site = `anatomy-${tag}.example`;
  const policy = { blockedCategories: ['adult'] };
  const unblurred = async who => (await imageCheckFor(policy, who.id)).unblurred;

  const [student, classmate, outsider, teacher, otherTeacher, admin] = await Promise.all([
    user('student', 'student'), user('classmate', 'student'), user('outsider', 'student'),
    user('teacher', 'teacher'), user('other', 'teacher'), user('admin', 'admin')]);
  const { rows: [cls] } = await query('INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [`Medical ${tag}`, teacher.id]);
  const { rows: [group] } = await query(`INSERT INTO groups (name, group_type) VALUES ($1, 'manual') RETURNING id`, [`Nursing ${tag}`]);
  try {
    await query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2), ($1, $3)', [cls.id, student.id, classmate.id]);
    assert.deepEqual(await unblurred(student), []);

    // Asking needs a sign-in and a reason, and a class of your own
    const ask = { kind: 'pictures', domain: `https://www.${site}/heart?x=1`, reason: 'Heart anatomy' };
    assert.equal((await call(null, 'POST', '/unblock-requests', { ...ask, requester_email: 'a@s.example' })).status, 401);
    assert.equal((await call(student, 'POST', '/unblock-requests', { ...ask, reason: ' ' })).status, 400);
    assert.equal((await call(student, 'POST', '/unblock-requests', { ...ask, class_id: cls.id })).status, 400);
    assert.equal((await call(otherTeacher, 'POST', '/unblock-requests', { ...ask, class_id: cls.id })).status, 404);
    assert.equal((await call(teacher, 'POST', '/unblock-requests', ask)).status, 404);
    const mine = await call(student, 'POST', '/unblock-requests', ask);
    assert.deepEqual([mine.status, mine.body.domain], [201, site]);
    assert.equal((await call(student, 'POST', '/unblock-requests', ask)).status, 409);
    assert.equal((await call(student, 'POST', '/unblock-requests', { domain: site })).status, 201, 'the blocked site itself is a separate request');
    const forClass = await call(teacher, 'POST', '/unblock-requests', { ...ask, class_id: cls.id });
    assert.equal(forClass.status, 201);
    assert.deepEqual(await unblurred(student), [], 'asking changes nothing');

    // Students and teachers can't decide or add one
    const yes = { status: 'approved', target: 'class', target_id: cls.id };
    for (const who of [student, teacher]) {
      assert.equal((await call(who, 'PATCH', `/unblock-requests/${forClass.body.id}`, yes)).status, 403);
      assert.equal((await call(who, 'POST', '/picture-exceptions', { target: 'class', target_id: cls.id, everywhere: true })).status, 403);
      assert.equal((await call(who, 'GET', '/picture-exceptions/targets?target=student&search=a')).status, 403);
    }

    // A code for the site doesn't answer it, and a bad choice leaves it waiting
    await call(admin, 'POST', '/override-codes', { domain: site, unblock_request_id: forClass.body.id });
    assert.equal((await call(admin, 'PATCH', `/unblock-requests/${forClass.body.id}`, { status: 'approved' })).status, 400);
    const { body: { requests } } = await call(admin, 'GET', '/unblock-requests?status=pending&limit=200');
    assert.equal(requests.find(r => r.id === forClass.body.id).class_name, `Medical ${tag}`);
    assert.deepEqual(requests.find(r => r.id === mine.body.id).student_classes, [{ id: cls.id, name: `Medical ${tag}` }]);

    // Approved for the class: only its students, only that site
    assert.equal((await call(admin, 'PATCH', `/unblock-requests/${forClass.body.id}`, yes)).status, 200);
    assert.equal((await call(admin, 'PATCH', `/unblock-requests/${forClass.body.id}`, yes)).status, 409);
    assert.deepEqual([await unblurred(student), await unblurred(classmate), await unblurred(outsider)], [[site], [site], []]);
    assert.deepEqual((await call(teacher, 'GET', `/picture-exceptions/class/${cls.id}`)).body, { sites: [site], requests: [] });
    assert.equal((await call(otherTeacher, 'GET', `/picture-exceptions/class/${cls.id}`)).status, 404);
    assert.deepEqual(await recordImageHit({ studentId: student.id, url: `https://${site}/`, images: 1, score: 0.99 }), { recorded: false });

    // It ends with the class
    await query('UPDATE classes SET is_active = false WHERE id = $1', [cls.id]);
    assert.deepEqual(await unblurred(student), []);

    // A group, everywhere, then removed
    await query('INSERT INTO group_members (group_id, user_id) VALUES ($1, $2)', [group.id, outsider.id]);
    assert.equal((await call(admin, 'POST', '/picture-exceptions', { target: 'group', target_id: group.id })).status, 400, 'every site has to be chosen');
    await call(admin, 'POST', '/picture-exceptions', { target: 'group', target_id: group.id, everywhere: true });
    assert.equal(await unblurred(outsider), true);
    const { body: all } = await call(admin, 'GET', '/picture-exceptions');
    const row = all.find(e => e.name === `Nursing ${tag}`);
    assert.deepEqual([row.target, row.host], ['group', null]);
    assert.equal((await call(admin, 'DELETE', `/picture-exceptions/${row.id}`)).status, 200);
    assert.deepEqual(await unblurred(outsider), []);

    // Denied: nothing changes
    assert.equal((await call(admin, 'PATCH', `/unblock-requests/${mine.body.id}`, { status: 'denied' })).status, 200);
    assert.deepEqual(await unblurred(student), []);
  } finally {
    server.close();
    await query('DELETE FROM override_codes WHERE domain = $1', [site]);
    await query('DELETE FROM unblock_requests WHERE domain = $1', [site]);
    await query('DELETE FROM classes WHERE id = $1', [cls.id]);
    await query('DELETE FROM groups WHERE id = $1', [group.id]);
    await query('DELETE FROM site_reviews WHERE host = $1', [site]);
    await query('DELETE FROM users WHERE google_id LIKE $1', [`${tag}%`]);
  }
});
