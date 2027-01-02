// Printed cards and the My Lesson sign-in: what works, what stops, and who may print.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { mayAsk } = require('../src/services/lessonSignIns');

test('a My Lesson sign-in opens lessons and nothing else', () => {
  const card = { lessonSignIn: 'x' };
  for (const ok of ['GET /v1/my-lesson', 'GET /v1/auth/me', 'POST /v1/classpulse/join/ABC123', 'GET /v1/classpulse/sessions/1/current', 'PUT /v1/classpulse/sessions/1/cards/2/example']) {
    assert.ok(mayAsk(card, ...ok.split(' ')), ok);
  }
  for (const no of ['POST /v1/auth/refresh', 'POST /v1/my-lesson/stay', 'GET /v1/extension/policy', 'POST /v1/extension/auth', 'GET /v1/chat/threads', 'GET /v1/classpulse/sessions/1/dashboard', 'GET /v1/classpulse/lessons', 'GET /v1/users/me/effective-policy', 'DELETE /v1/classpulse/join/ABC123']) {
    assert.ok(!mayAsk(card, ...no.split(' ')), no);
  }
  assert.ok(mayAsk({ role: 'student' }, 'GET', '/v1/extension/policy'));
});

test('student cards', { skip: !HAS_DB }, async t => {
  const { query } = require('../src/db');
  const cards = require('../src/services/studentCards');
  const app = express();
  app.use(express.json());
  app.use('/my-lesson', require('../src/routes/myLesson'));
  app.use('/student-cards', require('../src/routes/studentCards'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  t.after(() => server.close());
  const { rows: [endBefore] } = await query(`SELECT value FROM settings WHERE key = 'student_cards_end'`);
  t.after(() => (endBefore ? query(`UPDATE settings SET value = $1 WHERE key = 'student_cards_end'`, [endBefore.value]) : query(`DELETE FROM settings WHERE key = 'student_cards_end'`)));

  const person = async (name, role) => {
    const { rows: [u] } = await query('INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id', [`${name}-${Date.now()}@s.example`, `${name} Test`, role]);
    t.after(async () => { await query('DELETE FROM classes WHERE teacher_id = $1', [u.id]); await query('DELETE FROM audit_log WHERE actor_id = $1', [u.id]); await query('DELETE FROM users WHERE id = $1', [u.id]); });
    return { id: u.id, token: jwt.sign({ userId: u.id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const call = async (token, method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) } });
    return { status: res.status, body: res.status === 204 ? null : /json/.test(res.headers.get('content-type')) ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
  const [teacher, other, admin, amy, ben] = await Promise.all([['teacher', 'teacher'], ['other', 'teacher'], ['boss', 'superadmin'], ['amy', 'student'], ['ben', 'student']].map(p => person(...p)));
  const { rows: [cls] } = await query(`INSERT INTO classes (name, teacher_id) VALUES ('Cards', $1) RETURNING id`, [teacher.id]);
  await query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2), ($1, $3)', [cls.id, amy.id, ben.id]);

  // Who may print
  const print = `/student-cards/class/${cls.id}/print`;
  assert.equal((await call(other.token, 'POST', print, {})).status, 404);
  assert.equal((await call(amy.token, 'POST', print, {})).status, 403);
  assert.equal((await call(teacher.token, 'GET', '/student-cards/uses')).status, 403);
  const sheet = await call(teacher.token, 'POST', print, { student_ids: [amy.id] });
  assert.equal(sheet.body.subarray(0, 5).toString(), '%PDF-');
  assert.deepEqual((await call(teacher.token, 'GET', `/student-cards/class/${cls.id}`)).body.students.map(s => s.has_card), [true, false]);

  // Printing again gives the same card
  const codeOf = async who => (await cards.forPrinting([who.id])).students[0].code;
  const first = await codeOf(amy);
  assert.equal(await codeOf(amy), first);

  const scan = (code, more) => call(null, 'POST', '/my-lesson/card', { code, ipad: 'dmxq1abcd2', ...more });
  const mine = token => call(token, 'GET', '/my-lesson');
  const own = (await scan(first, { shared: false })).body.token;
  const shared = (await scan(first)).body.token;
  const life = token => { const { iat, exp } = jwt.decode(token); return exp - iat; };
  assert.equal(life(shared), 8 * 3600);
  assert.ok(life(own) > 300 * 86400);
  assert.equal((await mine(own)).body.name, 'amy Test');
  await call(shared, 'POST', '/my-lesson/sign-out');
  assert.equal((await mine(shared)).status, 401);
  assert.equal((await mine(own)).status, 200);

  // A replaced card stops, also where it was used, and the try is written down
  assert.equal((await call(other.token, 'POST', `/student-cards/student/${amy.id}/replace`)).status, 404);
  assert.equal((await call(teacher.token, 'POST', `/student-cards/student/${amy.id}/replace`)).status, 200);
  assert.equal((await mine(own)).status, 401);
  assert.deepEqual([(await scan(first)).status, (await scan(first)).body.result], [403, 'replaced']);
  assert.equal((await scan('AAAABBBBCCCCDDDD')).status, 404);
  assert.equal((await scan({ a: 1 })).status, 404);
  const second = await codeOf(amy);
  assert.notEqual(second, first);
  const again = (await scan(second, { shared: false })).body.token;

  // An account that is turned off
  await query('UPDATE users SET is_active = false WHERE id = $1', [amy.id]);
  assert.equal((await mine(again)).status, 401);
  assert.equal((await scan(second)).body.result, 'off');
  await query('UPDATE users SET is_active = true WHERE id = $1', [amy.id]);

  // With Google, on the student's own iPad
  const google = (await call(ben.token, 'POST', '/my-lesson/stay', {})).body.token;
  assert.equal((await mine(google)).body.name, 'ben Test');
  assert.equal((await call(teacher.token, 'POST', '/my-lesson/stay', {})).status, 403);

  // The school year
  const day = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  assert.equal((await call(admin.token, 'PUT', '/student-cards/settings', { ends_on: day(-3) })).status, 400);
  assert.equal((await call(teacher.token, 'PUT', '/student-cards/settings', { ends_on: day(5) })).status, 403);
  assert.equal((await call(admin.token, 'PUT', '/student-cards/settings', { ends_on: day(5) })).body.ends_on, day(5));
  assert.equal((await mine(again)).status, 200);
  for (const table of ['student_cards', 'lesson_sign_ins']) await query(`UPDATE ${table} SET ends_on = $2 WHERE student_id = $1`, [amy.id, day(-2)]);
  assert.equal((await mine(again)).status, 401);
  assert.equal((await scan(second)).body.result, 'ended');
  assert.notEqual(await codeOf(amy), second);
  await query(`UPDATE settings SET value = $1 WHERE key = 'student_cards_end'`, [`${Number(day(0).slice(0, 4)) - 3}-12-31`]);
  assert.ok(await cards.endsOn() >= day(-1));

  // The report
  const uses = (await call(admin.token, 'GET', '/student-cards/uses?search=amy&show=refused')).body.uses;
  assert.deepEqual(uses.map(u => u.result), ['ended', 'off', 'replaced', 'replaced']);
  assert.equal(uses[0].serial, 'DMXQ1ABCD2');
  assert.match((await call(admin.token, 'GET', '/student-cards/uses.csv?search=ben')).body.toString(), /"ben Test","Google","Signed in"/);
  const metrics = await require('../src/services/systemMetrics').SECTIONS.find(s => s.id === 'student_cards').collect();
  assert.ok(metrics.card_old_tries_1h >= 3 && metrics.card_sign_ins_1h >= 3);
});
