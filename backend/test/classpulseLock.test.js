// "Keep students on this lesson": who gets the lock, and which locks it ends.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
process.env.APP_URL ||= 'https://classguard.example.org';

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
  // A device that was off gets the lock when it is back, until staff end it for this student
  await insert('screen_lock_history', { student_id: people.free, staff_id: teacher.id, class_id: classes[0].id, classpulse: true });
  assert.equal(await pulse.missedLock(people.free), null, 'the lesson isn’t locked');
  await query('UPDATE classpulse_sessions SET classroom_lock_enabled = true WHERE id = $1', [session.id]);
  const missed = await pulse.missedLock(people.free);
  assert.deepEqual([missed.targetPath, missed.lockedBy, missed.again], [`/pulse/${session.join_code}`, 'teacher', true]);
  assert.doesNotMatch(missed.message, new RegExp(session.join_code));
  await query('UPDATE screen_lock_history SET ended_at = now() WHERE student_id = $1', [people.free]);
  assert.equal(await pulse.missedLock(people.free), null);

  // Opening the page again doesn't undo what staff did for this student
  const again = async how => {
    if (how) await query('UPDATE screen_lock_history SET ended_how = $2 WHERE student_id = $1', [people.free, how]);
    return during('teacher:lock_request', () => pulse.lockLate(session, people.free));
  };
  assert.deepEqual(await again('classpulse'), ['free']);
  assert.deepEqual(await again('override'), []);
  assert.deepEqual(await again('teacher'), []);
  await insert('screen_lock_history', { student_id: people.free, staff_id: teacher.id, class_id: classes[0].id, classpulse: true, locked_at: new Date(Date.now() + 1000) });
  assert.deepEqual(await again(), ['free'], 'the teacher locked the lesson again');
  await query('DELETE FROM screen_lock_history WHERE student_id = $1', [people.free]);
  assert.deepEqual(await again(), ['free'], 'late');

  const absent = Object.fromEntries((await pulse.whereabouts(session)).absent.map(s => [s.full_name, [s.in_test, s.penalty_box]]));
  assert.deepEqual([absent.test, absent.box, absent.free], [[true, false], [false, true], [false, false]]);
});

test('what students can do besides the lesson', { skip: !HAS_DB }, async t => {
  const { query } = require('../src/db');
  const pulse = require('../src/services/classpulseClass');
  const { resolvePolicy, invalidatePoliciesForClass } = require('../src/services/policyResolver');
  const { allowSite } = require('../src/services/liveClass');
  const insert = async (table, row) => (await query(
    `INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`)}) RETURNING *`, Object.values(row))).rows[0];
  const [teacher, kid] = await Promise.all(['teacher', 'student'].map(role => insert('users', { email: `access-${role}-${Date.now()}@lock.example`, full_name: role, role })));
  const cls = await insert('classes', { name: 'Access', teacher_id: teacher.id });
  await insert('class_members', { class_id: cls.id, student_id: kid.id });
  const running = await insert('lesson_sessions', { class_id: cls.id, teacher_id: teacher.id, is_active: true, restriction_mode: 'monitor' });
  t.after(async () => {
    await query('DELETE FROM classpulse_sessions WHERE teacher_id = $1', [teacher.id]);
    await query('DELETE FROM screen_lock_history WHERE student_id = $1', [kid.id]);
    await query('DELETE FROM lesson_sessions WHERE class_id = $1', [cls.id]);
    await query('DELETE FROM classes WHERE id = $1', [cls.id]);
    await query('DELETE FROM users WHERE id = ANY($1)', [[teacher.id, kid.id]]);
  });
  const read = (body, inClass = true) => pulse.readAccess(teacher.id, body, inClass);
  assert.deepEqual(await pulse.lastAccess(teacher.id), { access: 'tab', websites: null });
  assert.deepEqual(await read({}), { locked: false, websites: null });
  assert.deepEqual(await read({ access: 'lesson' }), { locked: true, websites: null });
  await assert.rejects(read({ access: 'all' }), { status: 400 });
  await assert.rejects(read({ access: 'websites', websites: [] }), { status: 400 });
  await assert.rejects(read({ access: 'websites', websites: ['book.example.org'] }, false), { status: 409 });
  const picked = await read({ access: 'websites', websites: ['https://book.example.org/page/3'] });
  assert.deepEqual(picked.websites.allowed_domains, ['book.example.org']);

  const made = await insert('classpulse_sessions', { teacher_id: teacher.id, class_id: cls.id, lesson_session_id: running.id, join_code: `A${Date.now().toString(36).slice(-5)}`.toUpperCase() });
  const now = async () => (await query('SELECT * FROM classpulse_sessions WHERE id = $1', [made.id])).rows[0];
  const policy = async () => { await invalidatePoliciesForClass(cls.id); return resolvePolicy(kid.id); };
  const who = { staffId: teacher.id };
  assert.equal((await policy()).mode, 'standard');
  await pulse.setAccess(made, picked, who);
  let got = await policy();
  assert.equal(got.mode, 'lesson');
  assert.ok(got.resolvedAllowDomains.some(d => d === 'book.example.org'));
  assert.ok(got.lessonOpenUrls.some(u => u.includes('/pulse/')));
  assert.equal((await pulse.lastAccess(teacher.id)).access, 'websites');
  await allowSite(cls.id, { site: 'notes.example.org' });
  assert.ok((await policy()).resolvedAllowDomains.some(d => d === 'notes.example.org'), 'Allow in Class');
  await pulse.setAccess(await now(), await read({ access: 'tab' }), who);
  assert.equal((await policy()).mode, 'standard', 'the class’s own filter is back');
  await pulse.setAccess(await now(), picked, who);
  await query("UPDATE classpulse_sessions SET status = 'ended' WHERE id = $1", [made.id]);
  assert.equal((await policy()).mode, 'standard', 'and after the lesson');
  await assert.rejects(pulse.setAccess(made, { locked: true }, who), { status: 409 });
});
