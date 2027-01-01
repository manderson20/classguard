// A raised hand and a new safety picture reach the class page, also when the
// student opened no page for a while. Uses the test database and Redis of CI.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');

test('the class page hears about a student nobody heard from lately', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const events = require('../src/events');
  const tag = `hand${Date.now().toString(36)}`;
  const sent = [];
  const room = name => ({ emit: (event, payload) => sent.push([name, event, payload.studentId]), except: () => room(name) });
  require('../src/sockets')({ use() {}, on() {}, to: room });
  const one = async (sql, args) => (await query(sql, args)).rows[0].id;
  const user = (name, role) => one('INSERT INTO users (google_id, email, role) VALUES ($1, $2, $3) RETURNING id', [`${tag}-${name}`, `${name}-${tag}@s.example`, role]);
  const student = await user('student', 'student');
  const teacher = await user('teacher', 'teacher');
  const cls = await one('INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [tag, teacher]);
  try {
    await query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [cls, student]);
    for (const event of ['student:raise_hand', 'student:screenshot', 'student:activity']) {
      await redis.del(`student:classes:${student}`);
      sent.length = 0;
      events.emit(event, { studentId: student, ts: Date.now(), url: 'https://example.org/' });
      for (let i = 0; i < 50 && !sent.length; i++) await new Promise(done => setTimeout(done, 20));
      assert.deepEqual(sent[0], [`class:${cls}`, event, student]);
    }
  } finally {
    await redis.del(`student:classes:${student}`);
    await query('DELETE FROM classes WHERE id = $1', [cls]);
    await query('DELETE FROM users WHERE google_id LIKE $1', [`${tag}-%`]);
  }
});
