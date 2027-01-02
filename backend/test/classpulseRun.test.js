// Running a ClassPulse lesson: timer, right answer, quick check, picking a student,
// showing one answer, and students at their own pace.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { readPace } = require('../src/services/classpulseRun');
const { rightAnswer } = require('../src/services/classpulseAnswers');

test('the pace a teacher asks for', () => {
  const soon = new Date(Date.now() + 3_600_000).toISOString();
  assert.deepEqual(readPace({}), { mode: 'teacher_paced', due_at: null });
  assert.equal(readPace({ mode: 'student_paced' }).mode, 'student_paced');
  assert.equal(readPace({ mode: 'teacher_paced', due_at: soon }).mode, 'student_paced');
  for (const due_at of ['yesterday', '2020-01-01', '2999-01-01']) assert.ok(readPace({ due_at }).error, due_at);
});

test('what the class sees as the right answer', () => {
  const options = [{ id: 'a', text: 'Yes', is_correct: false }, { id: 'b', text: 'No', is_correct: true }];
  assert.deepEqual(rightAnswer({ question_type: 'true_false' }, options), { text: 'No', option_ids: ['b'] });
  assert.equal(rightAnswer({ question_type: 'poll' }, options), null);
  assert.equal(rightAnswer({ question_type: 'number', settings: { answer: 0, margin: 2 } }).text, '0 (give or take 2)');
  assert.equal(rightAnswer({ question_type: 'number', settings: {} }), null);
  assert.equal(rightAnswer({ question_type: 'short_answer', settings: { accept: ['four', '4'] } }).text, 'four');
});

test('a teacher runs a lesson', { skip: !HAS_DB }, async t => {
  const { query } = require('../src/db');
  const run = require('../src/services/classpulseRun');
  const { endForClass } = require('../src/services/classpulseClass');
  const app = express();
  app.use(express.json());
  app.use('/classpulse', require('../src/routes/classpulse'));
  app.use('/my-lesson', require('../src/routes/myLesson'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  t.after(() => server.close());
  const person = async (name, role) => {
    const { rows: [u] } = await query('INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id', [`${name}-${Date.now()}@s.example`, name, role]);
    return { id: u.id, token: jwt.sign({ userId: u.id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const call = async (who, method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}` } });
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };
  const [teacher, other, ann, bob, eve] = await Promise.all([['teacher', 'teacher'], ['other', 'teacher'], ['ann', 'student'], ['bob', 'student'], ['eve', 'student']].map(p => person(...p)));
  const { rows: [cls] } = await query("INSERT INTO classes (name, teacher_id) VALUES ('Running', $1) RETURNING id", [teacher.id]);
  await query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2), ($1, $3)', [cls.id, ann.id, bob.id]);

  t.after(async () => {
    await query('DELETE FROM classpulse_sessions WHERE teacher_id = $1', [teacher.id]);
    await query('DELETE FROM classpulse_lessons WHERE teacher_id = $1', [teacher.id]);
    await query('DELETE FROM classes WHERE id = $1', [cls.id]);
    await query('DELETE FROM users WHERE id = ANY($1)', [[teacher, other, ann, bob, eve].map(p => p.id)]);
  });

  const { rows: [lesson] } = await query("INSERT INTO classpulse_lessons (teacher_id, title) VALUES ($1, 'Numbers') RETURNING id", [teacher.id]);
  const { rows: [one, two] } = await query('INSERT INTO classpulse_pages (lesson_id, position) VALUES ($1, 1), ($1, 2) RETURNING id', [lesson.id]);
  const question = async (page, settings) => (await query(
    "INSERT INTO classpulse_questions (page_id, question_type, prompt, settings, position) VALUES ($1, 'number', 'How many?', $2, 1) RETURNING id", [page.id, settings])).rows[0];
  const [q1, q2] = [await question(one, { answer: 4 }), await question(two, {})];

  const begin = async body => {
    const session = (await call(teacher, 'POST', '/classpulse/sessions/start', { lesson_id: lesson.id, ...body })).body;
    return { ...session, at: `/classpulse/sessions/${session.id}` };
  };
  const join = (who, s) => call(who, 'POST', `/classpulse/join/${s.join_code}`, {});
  const s = await begin({});
  for (const who of [ann, bob]) await join(who, s);
  const answer = (who, q, n, at = s.at) => call(who, 'POST', `${at}/response`, { question_id: q.id, numeric_value: n });
  const view = async (who, at = s.at) => (await call(who, 'GET', `${at}/current`)).body;
  const control = (body, who = teacher, page = one) => call(who, 'POST', `${s.at}/slide-run`, { page_id: page.id, ...body });

  await t.test('timer and right answer', async () => {
    assert.equal((await control({ action: 'timer', seconds: 60 }, other)).status, 404);
    assert.equal((await control({ action: 'timer', seconds: 60 }, ann)).status, 403);
    assert.equal((await control({ action: 'explode' })).status, 400);
    const { body: now } = await control({ action: 'timer', seconds: 60 });
    assert.ok(!now.closed && now.ms_left > 55_000 && now.ms_left <= 60_000);
    assert.ok((await control({ action: 'more', seconds: 30 })).body.ms_left > 80_000);
    assert.equal((await answer(ann, q1, 4)).status, 201);
    assert.equal('right' in (await view(ann)).page.questions[0], false);

    assert.deepEqual((await control({ action: 'close' })).body, { closed: true, revealed: false, ms_left: null });
    assert.equal((await answer(bob, q1, 5)).status, 201, 'what a page hands in by itself still counts');
    await query("UPDATE classpulse_slide_runs SET closes_at = now() - INTERVAL '10 seconds' WHERE session_id = $1", [s.id]);
    assert.equal((await answer(bob, q1, 4)).status, 409);

    await control({ action: 'reveal' });
    const seen = (await view(bob)).page;
    assert.deepEqual([seen.run.revealed, seen.questions[0].right.text, seen.questions[0].mine_right], [true, '4', false]);
    assert.equal((await view(ann)).page.questions[0].mine_right, true);
    await control({ action: 'open' });
    assert.equal((await answer(bob, q1, 4)).status, 201);
    assert.equal('right' in (await view(bob)).page.questions[0], false);
  });

  await t.test('quick check and picking', async () => {
    assert.equal((await call(ann, 'POST', `${s.at}/check`, { feeling: 'lost' })).status, 204);
    assert.equal((await call(ann, 'POST', `${s.at}/check`, { feeling: 'angry' })).status, 400);
    assert.equal((await call(eve, 'POST', `${s.at}/check`, { feeling: 'lost' })).status, 404);
    assert.equal((await view(ann)).check, 'lost');
    assert.deepEqual((await call(teacher, 'GET', `${s.at}/dashboard`)).body.checks, { got_it: [], not_sure: [], lost: ['ann'] });
    await call(teacher, 'POST', `${s.at}/clear-checks`, {});
    assert.equal((await view(ann)).check, null);

    const pick = async () => (await call(teacher, 'POST', `${s.at}/pick`, {})).body;
    const names = [await pick(), await pick()];
    assert.deepEqual(names.map(n => n.name).sort(), ['ann', 'bob']);
    assert.deepEqual([names[1].picked, names[1].of, (await pick()).picked], [2, 2, 1]);
  });

  await t.test('one answer, and the other way to show answers', async () => {
    const dashboard = async () => (await call(teacher, 'GET', `${s.at}/dashboard`)).body;
    const id = (await dashboard()).questionAggregates[0].responses[0].id;
    await call(teacher, 'POST', `${s.at}/show-answer`, { response_id: id });
    await call(teacher, 'POST', `${s.at}/board`, { question_id: q1.id, flipped: true });
    const { session } = await dashboard();
    assert.deepEqual([session.shown_response_id, session.flipped_question_ids, session.board_question_ids], [id, [q1.id], []]);
    assert.equal((await call(teacher, 'POST', `${s.at}/show-answer`, { response_id: one.id })).status, 404);
    await call(teacher, 'POST', `${s.at}/next`, {});
    assert.equal((await dashboard()).session.shown_response_id, null);
  });

  await t.test('own pace', async () => {
    const go = (who, page) => call(who, 'POST', `${s.at}/my-slide`, { page_id: page.id });
    assert.equal((await go(ann, one)).status, 409);
    await call(teacher, 'POST', `${s.at}/pace`, { mode: 'student_paced' });
    assert.equal((await view(ann)).page.id, two.id);
    const moved = (await go(ann, one)).body;
    assert.deepEqual([moved.page.id, moved.slides.map(p => [p.questions, p.answered])], [one.id, [[1, 1], [1, 0]]]);
    assert.equal((await view(bob)).page.id, two.id);
    assert.deepEqual((await call(teacher, 'GET', `${s.at}/dashboard`)).body.progress, { questions: 2, answered: { [ann.id]: 1, [bob.id]: 1 } });
    await call(teacher, 'POST', `${s.at}/pace`, { mode: 'teacher_paced' });
    assert.equal((await view(ann)).page.id, two.id);
    assert.equal((await answer(ann, q2, 1)).status, 201);
    await call(teacher, 'POST', `${s.at}/end`, {});
  });

  await t.test('open until a date', async () => {
    const due_at = new Date(Date.now() + 3_600_000).toISOString();
    const home = await begin({ class_id: cls.id, due_at, access: 'lesson' });
    assert.deepEqual([home.mode, home.lesson_session_id, home.classroom_lock_enabled], ['student_paced', null, false], 'nobody stays locked for days');
    assert.equal((await call(teacher, 'PUT', `${home.at}/access`, { access: 'lesson' })).status, 404);
    const mine = async who => (await call(who, 'GET', '/my-lesson')).body;
    assert.deepEqual([(await mine(ann)).lesson, (await mine(ann)).to_finish.map(l => l.code)], [null, [home.join_code]]);
    assert.deepEqual((await mine(eve)).to_finish, []);
    const inClass = await begin({ class_id: cls.id });
    assert.equal((await mine(ann)).lesson.code, inClass.join_code);
    await endForClass(cls.id, { classOver: true });
    await endForClass(cls.id);
    await join(ann, home);
    assert.equal((await view(ann, home.at)).page.id, one.id);
    await query("UPDATE classpulse_sessions SET due_at = now() - INTERVAL '1 minute' WHERE id = $1", [home.id]);
    assert.equal((await answer(ann, q1, 4, home.at)).status, 409);
    await run.endOverdue();
    assert.deepEqual(await view(ann, home.at), { ended: true });
  });
});
