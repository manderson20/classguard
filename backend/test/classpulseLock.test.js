// "Keep students on this lesson": who gets the lock, and which locks it ends.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');

test('a lesson locks only students who are free for it', { skip: !HAS_DB }, async t => {
  const { query } = require('../src/db');
  const events = require('../src/events');
  const pulse = require('../src/services/classpulseClass');
  const insert = async (table, row) => (await query(
    `INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`)}) RETURNING *`, Object.values(row))).rows[0];
  const person = (name, role) => insert('users', { email: `${name}-${Date.now()}@lock.example`, full_name: name, role });
  const teacher = await person('teacher', 'teacher'), other = await person('other', 'teacher');
  const names = ['free', 'test', 'box', 'elsewhere', 'locked'];
  const people = Object.fromEntries(await Promise.all(names.map(async n => [n, (await person(n, 'student')).id])));
  const classes = [await insert('classes', { name: 'Lock', teacher_id: teacher.id }), await insert('classes', { name: 'Other', teacher_id: other.id })];
  t.after(async () => {
    const ids = [teacher.id, other.id, ...Object.values(people)];
    await query('DELETE FROM classpulse_sessions WHERE teacher_id = $1', [teacher.id]);
    for (const table of ['screen_lock_history', 'lockdown_sessions', 'penalty_box']) await query(`DELETE FROM ${table} WHERE student_id = ANY($1)`, [ids]);
    await query('DELETE FROM lesson_sessions WHERE class_id = ANY($1)', [classes.map(c => c.id)]);
    await query('DELETE FROM classes WHERE id = ANY($1)', [classes.map(c => c.id)]);
    await query('DELETE FROM users WHERE id = ANY($1)', [ids]);
  });
  for (const id of Object.values(people)) await insert('class_members', { class_id: classes[0].id, student_id: id });
  await insert('class_members', { class_id: classes[1].id, student_id: people.elsewhere });
  const running = await insert('lesson_sessions', { class_id: classes[0].id, teacher_id: teacher.id, name: 'One', is_active: true, started_at: new Date(Date.now() - 60_000) });
  await insert('lesson_sessions', { class_id: classes[1].id, teacher_id: other.id, name: 'Two', is_active: true });
  await insert('lockdown_sessions', { student_id: people.test, teacher_id: teacher.id, target_url: 'https://quiz.example.org/' });
  await insert('penalty_box', { student_id: people.box, placed_by: teacher.id, reason: 'Test' });
  const session = await insert('classpulse_sessions', { teacher_id: teacher.id, class_id: classes[0].id, lesson_session_id: running.id, join_code: `L${Date.now().toString(36).slice(-5)}`.toUpperCase() });

  const heard = [];
  const on = ({ studentId }) => heard.push(names.find(n => people[n] === studentId));
  const during = async (event, work) => {
    heard.length = 0;
    events.on(event, on);
    await work();
    events.off(event, on);
    return [...heard].sort();
  };
  assert.deepEqual(await during('teacher:lock_request', () => pulse.lock(session, { staffId: teacher.id })), ['free', 'locked']);
  assert.deepEqual(await during('teacher:lock_request', () => pulse.lock(session, { staffId: teacher.id }, [people.box])), []);
  await insert('screen_lock_history', { student_id: people.locked, staff_id: other.id, classpulse: false });
  assert.deepEqual(await during('teacher:unlock_request', () => pulse.releaseLock(session)), ['box', 'elsewhere', 'free', 'test']);
  assert.deepEqual(await during('teacher:lock_request', () => pulse.lock(session, { staffId: teacher.id })), ['free']); // the other teacher's lock was there first
  const absent = Object.fromEntries((await pulse.notThere(session)).map(s => [s.full_name, [s.in_test, s.penalty_box]]));
  assert.deepEqual([absent.test, absent.box, absent.free], [[true, false], [false, true], [false, false]]);
});
