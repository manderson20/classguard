// One student can't overload ClassGuard for the others, and an urgent alert
// still always gets through. The parts with a database use the one of CI.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
process.env.SCREENSHOT_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'cg-shots-'));

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const { Allowance, studentLimit } = require('../src/services/fairUse');
after(() => fs.rmSync(process.env.SCREENSHOT_DIR, { recursive: true, force: true }));

test('an allowance runs out for one person, and comes back', () => {
  const a = new Allowance({ burst: 3, perSecond: 1 });
  assert.deepEqual([1, 2, 3, 4].map(() => a.take('x', 1, 1000)), [true, true, true, false]);
  assert.ok(a.take('y', 1, 1000));
  assert.ok(a.take('x', 1, 2500));
  assert.ok(!a.take('x', 1, 2600));
  a.take('z', 1, 200_000); // long after: forgotten, so memory stays small
  assert.equal(a.people.size, 1);
});

const ask = (claims, path, size = 100) => {
  let answer = 'open';
  const res = { set: () => res, status: (code) => { answer = code; return res; }, json() {} };
  studentLimit(claims, { path, headers: { 'content-length': String(size) } }, res, () => {});
  return answer;
};

test('students have a limit, staff and signed-out visitors none here', () => {
  const student = { userId: 's1', role: 'student' };
  // A class day at its busiest: 1000 small requests and 20 pictures at once.
  for (let i = 0; i < 1000; i++) assert.equal(ask(student, '/v1/extension/tab-event'), 'open');
  for (let i = 0; i < 10; i++) assert.equal(ask(student, '/v1/extension/liveview-frame', 200_000), 'open');
  const big = Array.from({ length: 20 }, () => ask(student, '/v1/extension/screenshot', 9_000_000));
  assert.equal(big.at(-1), 429);
  // What decides whether a site opens isn't used up by that.
  assert.equal(ask(student, '/v1/extension/may-open'), 'open');
  assert.equal(ask({ userId: 's2', role: 'student' }, '/v1/extension/tab-event'), 'open');
  for (let i = 0; i < 3000; i++) { assert.equal(ask({ userId: 't', role: 'teacher' }, '/v1/x'), 'open'); assert.equal(ask(null, '/v1/x'), 'open'); }
});

test('the live connection: a class page joins 200 rooms at once, a flood is cut off', async () => {
  const io = new EventEmitter();
  io.use = () => {};
  io.to = io.in = () => ({ emit() {}, except: () => ({ emit() {} }), fetchSockets: async () => [] });
  require('../src/sockets')(io);
  const connect = (userId, role) => {
    const socket = new EventEmitter();
    Object.assign(socket, { user: { userId, role, permissions: new Set() }, closed: false, left: 0, join() {}, leave() { socket.left += 1; }, disconnect() { socket.closed = true; } });
    io.emit('connection', socket);
    return socket;
  };
  const teacher = connect('t1', 'teacher');
  for (let i = 0; i < 200; i++) { teacher.emit('leave:liveview', `s${i}`); teacher.emit('leave:class', `c${i}`); }
  await new Promise(r => setImmediate(r));
  assert.equal(teacher.left, 400);

  const student = connect('s1', 'student');
  for (let i = 0; i < 5000 && !student.closed; i++) student.emit('leave:class', 'x');
  assert.ok(student.closed);
  assert.ok(student.left <= 610);
  // Another connection of the same student doesn't start over.
  const again = connect('s1', 'student');
  for (let i = 0; i < 50; i++) again.emit('leave:class', 'x');
  assert.ok(again.left < 5);
  assert.equal(teacher.closed, false);
});

test('repeated alerts become one, an urgent one is never dropped, and requests have a limit', { skip: !HAS_DB }, async () => {
  const express = require('express');
  const jwt = require('jsonwebtoken');
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const config = require('../src/config');
  const events = require('../src/events');
  const tag = `fair${Date.now().toString(36)}`;
  const { rows: [{ id }] } = await query(`INSERT INTO users (google_id, email, role) VALUES ($1, $2, 'student') RETURNING id`, [tag, `${tag}@s.example`]);
  const headers = { authorization: `Bearer ${jwt.sign({ userId: id, email: `${tag}@s.example`, role: 'student' }, config.jwt.secret)}`, 'content-type': 'application/json' };
  const app = express().use(express.json({ limit: '20mb' }))
    .use('/extension', require('../src/routes/extension')).use('/unblock-requests', require('../src/routes/unblockRequests'));
  const server = app.listen(0);
  const post = (path, body, h = headers) => fetch(`http://127.0.0.1:${server.address().port}${path}`, { method: 'POST', headers: h, body: JSON.stringify(body) });
  const shot = (more) => post('/extension/screenshot', { data_url: 'data:image/png;base64,iVBORw0KGgo=', url: 'https://x.example/', ...more }).then(r => r.json());
  assert.equal((await shot({ data_url: 'data:image/png;base64,PGgxPg==' })).error, 'not a picture');
  const urgent = () => shot({ trigger: 'risky_category', trigger_detail: 'self_harm' });
  let alerts = 0;
  const count = ({ studentId }) => { if (studentId === id) alerts += 1; };
  events.on('safety:urgent_alert', count);
  try {
    // Use up what this student may send with pictures that aren't urgent.
    const kept = [];
    for (let i = 0; i < 45; i++) kept.push((await shot({ trigger: 'manual' })).id);
    assert.ok(kept.slice(0, 40).every(Boolean));
    assert.equal(kept.at(-1), null);

    // Several at the same moment are one alert too.
    const same = await Promise.all(Array.from({ length: 8 }, urgent));
    const [first] = same.filter(s => s.id);
    assert.ok(first, 'kept, although nothing else is');
    assert.equal(alerts, 1);
    await query('UPDATE screenshots SET repeats = 0 WHERE id = $1', [first.id]);
    await Promise.all(Array.from({ length: 12 }, urgent));
    assert.equal(alerts, 1);
    const { rows: [row] } = await query('SELECT repeats, alerted_at, last_repeat_at FROM screenshots WHERE id = $1', [first.id]);
    assert.equal(row.repeats, 12);
    assert.ok(row.alerted_at && row.last_repeat_at);

    // Once staff dealt with it, the next one alerts again.
    await query(`UPDATE screenshots SET status = 'resolved' WHERE id = $1`, [first.id]);
    await Promise.all([urgent(), urgent(), urgent()]);
    assert.equal(alerts, 2);

    const codes = [];
    for (let i = 0; i < 25; i++) codes.push((await post('/unblock-requests', { domain: `${tag}-${i}.example`, reason: 'x'.repeat(5000) })).status);
    assert.ok(codes.slice(0, 20).every(c => c === 201), codes.join());
    assert.equal(codes.at(-1), 429);
    const { rows: [{ most }] } = await query('SELECT max(length(reason)) AS most FROM unblock_requests WHERE student_id = $1', [id]);
    assert.equal(most, 2000);
    assert.equal((await post('/unblock-requests', { domain: { a: 1 } })).status, 400);
  } finally {
    events.off('safety:urgent_alert', count);
    server.close();
    await query('DELETE FROM unblock_requests WHERE student_id = $1', [id]);
    await query('DELETE FROM screenshots WHERE student_id = $1', [id]);
    await query('DELETE FROM users WHERE id = $1', [id]);
    await redis.del(`fair-use:alert:${id}:self_harm`);
  }
});
