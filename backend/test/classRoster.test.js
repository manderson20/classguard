// Making a class by hand and adding students by email, through the real API
// and database. Skipped without DATABASE_URL, like rolesApi.test.js.
const { test, before, after } = require('node:test');
const assert  = require('node:assert/strict');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

let server, base, pool, jwt, config, classId;
const tag = `r${Date.now()}`;
const people = {};
const email = name => `${name}.${tag}@example.test`;

async function person(name, role, active = true) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, full_name, role, is_active) VALUES ($1, $2, $3, $4) RETURNING id, email, role`,
    [email(name), `${name} Test`, role, active]
  );
  people[name] = row;
}

async function call(who, method, path, body) {
  const p = people[who];
  const token = jwt.sign({ userId: p.id, email: p.email, role: p.role }, config.jwt.secret);
  const res = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  jwt    = require('jsonwebtoken');
  config = require('../src/config');
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/classes', require('../src/routes/classes'));
  app.use('/users', require('../src/routes/users'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  await person('boss', 'superadmin');
  await person('teacher', 'teacher');
  await person('one', 'student');
  await person('two', 'student');
  await person('gone', 'student', false);
  const { status, body } = await call('boss', 'POST', '/classes', { name: `Class ${tag}`, teacher_id: people.boss.id });
  assert.equal(status, 201);
  classId = body.id;
});

after(async () => {
  if (!HAS_DB) return;
  const ids = Object.values(people).map(p => p.id);
  await pool.query('DELETE FROM classes WHERE teacher_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
  server.close();
});

test('adding by email says what happened to every address', options, async () => {
  const add = emails => call('boss', 'POST', `/classes/${classId}/members`, { emails });
  assert.equal((await add([email('one')])).status, 201);

  const { status, body } = await add([
    ` ${email('one').toUpperCase()} `, email('two'), email('two'), email('teacher'), email('gone'), email('nobody'),
  ]);
  assert.equal(status, 201);
  assert.deepEqual(body, {
    added:        [email('two')],
    already:      [email('one')],
    not_students: [email('teacher')],
    not_found:    [email('gone'), email('nobody')],
  });

  const cls = await call('boss', 'GET', `/classes/${classId}`);
  assert.deepEqual(cls.body.members.map(m => m.email).sort(), [email('one'), email('two')]);
});

test('bad lists and unknown classes are refused', options, async () => {
  const path = `/classes/${classId}/members`;
  for (const emails of [[], 'a@example.test', [1]]) {
    assert.equal((await call('boss', 'POST', path, { emails })).status, 400);
  }
  const missing = '/classes/00000000-0000-0000-0000-000000000000/members';
  assert.equal((await call('boss', 'POST', missing, { emails: [email('one')] })).status, 404);
});

test('a teacher without All classes cannot make a class or add students', options, async () => {
  assert.equal((await call('teacher', 'POST', '/classes', { name: 'x', teacher_id: people.teacher.id })).status, 403);
  assert.equal((await call('teacher', 'POST', `/classes/${classId}/members`, { emails: [email('one')] })).status, 403);
});

test('the teacher search leaves students out', options, async () => {
  const { body } = await call('boss', 'GET', `/users?staff=1&search=${tag}`);
  assert.deepEqual(body.users.map(u => u.email).sort(), [email('boss'), email('teacher')]);
});
