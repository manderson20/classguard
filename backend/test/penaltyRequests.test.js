// Teachers ask for the Penalty Box, and someone else decides.
// Uses the migrated test database and Redis that CI provides.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

test('a teacher asks, and an administrator puts the student in', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const events = require('../src/events');
  const { resolvePolicy } = require('../src/services/policyResolver');
  const tag = `pen${Date.now().toString(36)}`;
  const app = express();
  app.use(express.json());
  app.use('/penalty-box', require('../src/routes/penaltyBox'));
  app.use('/classes', require('../src/routes/classes'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));

  const ids = [];
  const user = async (name, role) => {
    const { rows: [u] } = await query(
      'INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, $3, $4) RETURNING id', [`${tag}-${name}`, `${name}-${tag}@s.example`, name, role]);
    ids.push(u.id);
    return { id: u.id, token: jwt.sign({ userId: u.id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const call = async (who, method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}` },
    });
    return { status: res.status, body: await res.json() };
  };
  const classOf = async (teacher, students) => {
    const { rows: [c] } = await query('INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [`${tag} class`, teacher.id]);
    for (const s of students) await query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [c.id, s.id]);
    return c.id;
  };
  let classId;

  try {
    const [ann, bob, cat] = [await user('ann', 'student'), await user('bob', 'student'), await user('cat', 'student')];
    const teacher = await user('teacher', 'teacher');
    const other = await user('other', 'teacher');
    const admin = await user('admin', 'admin');
    classId = await classOf(teacher, [ann, bob]);
    await classOf(other, [ann]);
    const ask = (who, students, reason = 'Games') => call(who, 'POST', '/penalty-box/requests', { student_ids: students.map(s => s.id), class_id: classId, reason });
    const member = async s => (await call(teacher, 'GET', `/classes/${classId}`)).body.members.find(m => m.id === s.id);

    // Not by themselves, not through the API either
    assert.equal((await call(teacher, 'POST', '/penalty-box', { student_id: ann.id })).status, 403);
    assert.equal((await call(ann, 'POST', '/penalty-box/requests', { student_ids: [bob.id], reason: 'x' })).status, 403);
    assert.equal((await ask(teacher, [cat])).status, 403);          // not their student
    assert.equal((await ask(teacher, [ann], '  ')).status, 400);    // no reason
    assert.equal((await call(teacher, 'POST', '/penalty-box/requests', { student_ids: ['x'], reason: 'x' })).status, 400);
    assert.equal((await ask(admin, [teacher])).status, 400);        // never staff

    const heard = new Promise(done => events.once('penalty:requested', done));
    assert.deepEqual((await ask(teacher, [ann])).body, { requested: 1, left_out: 0 });
    assert.deepEqual({ ...(await heard), id: 0 }, { id: 0, name: 'ann', teacher: 'teacher' });
    assert.equal((await member(ann)).penalty_requested, true);
    assert.equal((await member(ann)).policy_mode, 'standard');
    assert.equal((await ask(other, [ann])).status, 409);            // one waiting request per student
    assert.deepEqual((await ask(teacher, [ann, bob])).body, { requested: 1, left_out: 1 });

    // Each teacher sees their own, and only an administrator answers
    const mine = (await call(teacher, 'GET', '/penalty-box/requests')).body;
    assert.deepEqual(mine.map(r => r.student_name).sort(), ['ann', 'bob']);
    assert.deepEqual((await call(other, 'GET', '/penalty-box/requests')).body, []);
    const [annAsk, bobAsk] = ['ann', 'bob'].map(n => mine.find(r => r.student_name === n));
    assert.equal(annAsk.class_name, `${tag} class`);
    assert.equal((await call(teacher, 'PATCH', `/penalty-box/requests/${annAsk.id}`, { status: 'approved' })).status, 403);
    assert.equal((await call(teacher, 'GET', '/penalty-box/requests/pending-count')).status, 403);
    assert.ok((await call(admin, 'GET', '/penalty-box/requests/pending-count')).body.count >= 2);

    const told = new Promise(done => events.once('penalty:answered', done));
    assert.equal((await call(admin, 'PATCH', `/penalty-box/requests/${annAsk.id}`, { status: 'approved', message: 'Agreed' })).status, 200);
    assert.deepEqual(await told, { userId: teacher.id, id: annAsk.id, name: 'ann', status: 'approved', message: 'Agreed' });
    assert.equal((await call(admin, 'PATCH', `/penalty-box/requests/${annAsk.id}`, { status: 'declined' })).status, 409);
    assert.equal((await resolvePolicy(ann.id)).mode, 'penalty_box');
    assert.deepEqual([(await member(ann)).policy_mode, (await member(ann)).penalty_requested], ['penalty_box', false]);
    const [entry] = (await call(teacher, 'GET', '/penalty-box')).body.filter(e => e.student_id === ann.id);
    assert.deepEqual([entry.reason, entry.placed_by_name, entry.requested_by_name], ['Games', 'admin', 'teacher']);
    assert.equal((await ask(teacher, [ann])).status, 409);          // already in it

    // Declining changes nothing for the student
    assert.equal((await call(admin, 'PATCH', `/penalty-box/requests/${bobAsk.id}`, { status: 'declined', message: 'Not yet' })).status, 200);
    assert.notEqual((await resolvePolicy(bob.id)).mode, 'penalty_box');
    assert.equal((await call(teacher, 'GET', '/penalty-box/requests')).body.find(r => r.id === bobAsk.id).answer_message, 'Not yet');

    // Taking a request back, and only your own
    await ask(teacher, [bob]);
    const again = (await call(teacher, 'GET', '/penalty-box/requests')).body.find(r => r.status === 'pending');
    assert.equal((await call(other, 'DELETE', `/penalty-box/requests/${again.id}`)).status, 404);
    assert.equal((await call(teacher, 'DELETE', `/penalty-box/requests/${again.id}`)).status, 200);

    // Put in directly while a request waits: the request is answered with it
    await ask(teacher, [bob]);
    assert.equal((await call(admin, 'POST', '/penalty-box', { student_id: bob.id })).status, 201);
    assert.ok((await call(teacher, 'GET', '/penalty-box/requests')).body.every(r => r.status !== 'pending'));

    // Teachers still release their own students
    assert.equal((await call(other, 'DELETE', `/penalty-box/${bob.id}`)).status, 403);
    assert.equal((await call(teacher, 'DELETE', `/penalty-box/${bob.id}`)).status, 200);
  } finally {
    server.close();
    await query('DELETE FROM penalty_box WHERE student_id = ANY($1)', [ids]);
    await query('DELETE FROM class_members WHERE student_id = ANY($1)', [ids]);
    await query('DELETE FROM classes WHERE teacher_id = ANY($1)', [ids]);
    await query('DELETE FROM users WHERE id = ANY($1)', [ids]);
  }
});

test('roles from before 0.73.0 keep what they could do, except that teachers now ask', { skip: !HAS_DB }, async () => {
  const { pool } = require('../src/db');
  const { syncRoles } = require('../src/services/roleSync');
  const client = await pool.connect();
  try {
    await client.query('BEGIN'); // rolled back at the end
    const NEW = ['penalty_box_ask.edit', 'penalty_box_release.edit', 'penalty_box_place.edit', 'penalty_box_requests.view', 'penalty_box_requests.edit'];
    await client.query('DELETE FROM custom_role_permissions WHERE permission_key = ANY($1)', [NEW]);
    await client.query('DELETE FROM permission_keys_seen WHERE permission_key = ANY($1)', [NEW]);
    const { rows: [custom] } = await client.query(`INSERT INTO custom_roles (name) VALUES ('Dean ${Date.now()}') RETURNING id`);
    await client.query(`INSERT INTO permission_keys_seen VALUES ('penalty_box.edit')`);
    await client.query(`INSERT INTO custom_role_permissions (role_id, permission_key)
      SELECT id, 'penalty_box.edit' FROM custom_roles WHERE base_role IN ('admin', 'teacher') OR id = $1`, [custom.id]);
    await syncRoles(client);
    const held = async where => (await client.query(
      `SELECT permission_key FROM custom_role_permissions WHERE role_id = (SELECT id FROM custom_roles WHERE ${where}) AND permission_key LIKE 'penalty_box%' AND permission_key <> 'penalty_box.view'`)).rows.map(r => r.permission_key).sort();
    assert.deepEqual(await held(`base_role = 'teacher'`), ['penalty_box_ask.edit', 'penalty_box_release.edit']);
    assert.deepEqual(await held(`base_role = 'admin'`), [...NEW].sort());
    assert.deepEqual(await held(`id = '${custom.id}'`), ['penalty_box_place.edit', 'penalty_box_release.edit']);
    assert.deepEqual((await syncRoles(client)).added, []);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});
