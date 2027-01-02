// Questions on any slide: what students may send, and who sees what.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { KINDS, readAnswer, parseDrawing, cleanSettings, cleanPoints, forStudents, isRight } = require('../src/services/classpulseAnswers');

test('answers are rebuilt from what a student sends', () => {
  const draw = { question_type: 'draw', settings: {} };
  const sent = JSON.parse(readAnswer(draw, { drawing: { items: [
    { c: 99, p: [-5, 10, 2000, 99999, 7], evil: '<script>' }, { c: 1, t: '  Rain \n here ', x: 12.6, y: 3 }, { p: [] }, { t: ' ' }, null,
  ] } }).drawing_data);
  assert.deepEqual(sent, { items: [{ c: 4, p: [0, 10, 1000, 4000] }, { c: 1, t: 'Rain here', x: 13, y: 3 }] });
  const huge = Array.from({ length: 2000 }, () => ({ c: 0, p: Array(5000).fill(500) }));
  assert.ok(readAnswer(draw, { drawing: { items: huge } }).drawing_data.length < 80_000);
  for (const drawing of [undefined, null, 'x', { items: [] }, { items: 'x' }]) assert.ok(readAnswer(draw, { drawing }).error);

  const drag = { question_type: 'drag', settings: cleanSettings('drag', { markers: ['Me', 'You'] }) };
  assert.deepEqual(JSON.parse(readAnswer(drag, { drawing: { places: [{ i: 1, x: 5, y: 6 }, { i: 1, x: 9, y: 9 }, { i: 2, x: 1, y: 1 }, { i: 'a' }] } }).drawing_data),
    { places: [{ i: 1, x: 5, y: 6 }] });

  const number = { question_type: 'number', settings: {} };
  assert.equal(readAnswer(number, { numeric_value: 0 }).numeric_value, 0);
  assert.equal(readAnswer(number, { numeric_value: '-2.5' }).numeric_value, -2.5);
  for (const numeric_value of ['', ' ', 'two', null, true, Infinity, 1e300]) assert.ok(readAnswer(number, { numeric_value }).error, String(numeric_value));

  const options = { option_ids: ['a', 'b', 'c'] };
  const pick = (question_type, settings, option_ids) => readAnswer({ question_type, settings, ...options }, { option_ids }).option_ids;
  assert.deepEqual(pick('poll', { multiple: true }, ['a', 'a', 'c', 'x']), ['a', 'c']);
  assert.deepEqual(pick('poll', {}, ['b', 'c']), ['b']);
  assert.equal(pick('multiple_choice', {}, ['x']), undefined);
  assert.equal(readAnswer({ question_type: 'short_answer', settings: { max_chars: 50 } }, { text_value: 'x'.repeat(90) }).text_value.length, 50);
  assert.ok(readAnswer({ question_type: 'exit_ticket' }, { text_value: 'Rating: 9/4', numeric_value: 9 }).error);
});

test('a number can have a right answer, which students never receive', () => {
  const settings = cleanSettings('number', { answer: '0.3', margin: '-0.1', other: 1 });
  assert.deepEqual(settings, { answer: 0.3, margin: 0.1 });
  assert.deepEqual(forStudents(settings), {});
  const number = (numeric_value, s) => isRight({ question_type: 'number', settings: s }, { numeric_value });
  assert.equal(number('0.4', settings), true);
  assert.equal(number(0.1 + 0.2, { answer: 0.3 }), true);
  assert.equal(number(0.41, settings), false);
  assert.equal(number(5, {}), null);

  const words = cleanSettings('short_answer', { accept: [' Evaporation ', ''] });
  assert.deepEqual(words, { max_chars: 500, accept: ['Evaporation'] });
  assert.deepEqual(forStudents(words), { max_chars: 500 });
  const text = (text_value, s) => isRight({ question_type: 'short_answer', settings: s }, { text_value });
  assert.deepEqual([text('evaporation.', words), text('rain', words), text('rain', {})], [true, false, null]);
  assert.equal(isRight({ question_type: 'draw' }, {}), null);
  assert.deepEqual([cleanPoints('draw', '2.5'), cleanPoints('draw', 0), cleanPoints('draw', ''), cleanPoints('poll', 2), cleanPoints('draw', 1e9)], [2.5, null, null, null, 1000]);
  assert.deepEqual(cleanSettings('number', { answer: '' }), {});
});

test('a lesson with every kind of answer', { skip: !HAS_DB }, async () => {
  const settings = require('./helpers/ownSettings')({ classpulse_drawing_enabled: 'true' });
  const { query } = require('../src/db');
  const events = require('../src/events');
  const app = express();
  app.use(express.json());
  app.use('/classpulse', require('../src/routes/classpulse'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  const tag = `pulse${Date.now().toString(36)}`;
  const ids = [];
  const user = async (name, role) => {
    const { rows: [u] } = await query('INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, $3, $4) RETURNING id',
      [`${tag}-${name}`, `${name}-${tag}@s.example`, name, role]);
    ids.push(u.id);
    return jwt.sign({ userId: u.id, role }, process.env.JWT_SECRET, { expiresIn: '5m' });
  };
  const call = async (token, method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/classpulse${path}`, {
      method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) } });
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };
  const drawing = value => { settings.classpulse_drawing_enabled = value; };

  try {
    const [teacher, other, ann, bob] = [await user('teacher', 'teacher'), await user('other', 'teacher'), await user('ann', 'student'), await user('bob', 'student')];
    const lesson = (await call(teacher, 'POST', '/lessons', { title: tag })).body;
    // An ordinary slide, as an imported one is
    const page = (await call(teacher, 'POST', `/lessons/${lesson.id}/pages`, { title: 'Map' })).body;
    const add = (question_type, more) => call(teacher, 'POST', `/pages/${page.id}/questions`, { question_type, prompt: `${question_type}?`, ...more });
    const draw = (await add('draw')).body;
    const drag = (await add('drag', { settings: { markers: [] } })).body;
    const number = (await add('number', { points: 3, settings: { answer: 100, margin: 1 } })).body;
    const poll = (await add('poll', { settings: { multiple: true }, options: [{ text: 'Red', is_correct: true }, { text: 'Blue' }, { text: ' ' }] })).body;
    assert.deepEqual(drag.settings, { markers: [''] });
    assert.deepEqual(poll.options.map(o => [o.text, o.is_correct]), [['Red', false], ['Blue', false]]);
    assert.equal((await add('hologram')).status, 400);
    assert.equal((await add('toString')).status, 400);
    assert.equal((await call(other, 'POST', `/pages/${page.id}/questions`, { question_type: 'draw', prompt: 'x' })).status, 403);

    // Changing a slide: what isn't sent stays, and empty clears
    const put = body => call(teacher, 'PUT', `/lessons/${lesson.id}/pages/${page.id}`, body);
    await put({ body: 'Text', teacher_notes: 'Notes' });
    assert.deepEqual((({ title, body, teacher_notes }) => [title, body, teacher_notes])((await put({ body: '' })).body), ['Map', null, 'Notes']);

    // An option keeps its id, in a new order too
    const [red, blue] = poll.options;
    const edited = (await call(teacher, 'PUT', `/questions/${poll.id}`, { options: [{ ...blue, text: 'Navy' }, { text: 'Green' }, red] })).body.options;
    assert.deepEqual(edited.map(o => o.text), ['Navy', 'Green', 'Red']);
    assert.deepEqual([edited[0].id, edited[2].id], [blue.id, red.id]);

    const session = (await call(teacher, 'POST', '/sessions/start', { lesson_id: lesson.id })).body;
    const open = await call(null, 'GET', `/join/${session.join_code}`);
    assert.ok(!JSON.stringify(open.body).match(/is_correct|"answer"|"margin"/));
    for (const s of [ann, bob]) await call(s, 'POST', `/join/${session.join_code}`, {});
    const answer = (who, question, body) => call(who, 'POST', `/sessions/${session.id}/response`, { question_id: question.id, ...body });
    const lines = { items: [{ c: 1, p: [1, 2, 3, 4] }] };
    assert.equal((await answer(ann, draw, { drawing: lines })).status, 201);
    assert.equal((await answer(ann, draw, { drawing: {} })).status, 400);
    assert.equal((await answer(ann, number, { numeric_value: 0 })).status, 201);
    assert.equal((await answer(bob, number, { numeric_value: 101 })).status, 201);
    assert.equal((await answer(ann, poll, { option_ids: [red.id, blue.id] })).status, 201);
    assert.equal((await answer(bob, drag, { drawing: { places: [{ i: 0, x: 500, y: 200 }] } })).status, 201);

    // Students get their own answer back, and never the right one
    const mine = (await call(ann, 'GET', `/sessions/${session.id}/current`)).body.page.questions;
    assert.deepEqual(mine[0].my_answer.drawing, lines);
    assert.equal(mine[1].my_answer, null);
    assert.ok(!JSON.stringify(mine).match(/is_correct|"answer"|"margin"|is_right/));

    const board = async () => (await call(teacher, 'GET', `/sessions/${session.id}/dashboard`)).body;
    let [d, g, n, p] = (await board()).questionAggregates;
    assert.deepEqual([d.aggregate.type, g.aggregate.type, n.aggregate.type, p.aggregate.type], ['draw', 'drag', 'number', 'tally']);
    assert.deepEqual(d.responses[0].drawing, lines);
    assert.deepEqual(n.responses.map(r => [r.numeric_value, r.is_right]), [[0, false], [101, true]]);
    assert.deepEqual(p.aggregate.options.map(o => o.count), [1, 0, 1]);

    // The teacher writes on the slide: only what is new goes out, and nobody else can write
    const sent = [];
    const onInk = e => sent.push([e.version, e.keep, e.items.length]);
    events.on('classpulse:ink', onInk);
    const write = (who, body) => call(who, 'PUT', `/sessions/${session.id}/ink`, { page_id: page.id, ...body });
    const [one, two] = [{ c: 0, p: [1, 1, 5, 5] }, { c: 2, p: [9, 9, 20, 20] }];
    assert.equal((await write(teacher, { version: 0, keep: 0, items: [one] })).status, 200);
    assert.equal((await write(teacher, { version: 1, keep: 1, items: [two, { bad: 1 }] })).body.version, 2);
    const late = await write(teacher, { version: 1, keep: 0, items: [] });
    assert.deepEqual([late.status, late.body.ink], [409, { version: 2, items: [one, two] }]);
    assert.equal((await write(ann, { version: 2, keep: 0, items: [] })).status, 403);
    assert.equal((await write(teacher, { version: 2, keep: 2, items: Array(399).fill(one) })).status, 400);
    assert.equal((await write(teacher, { page_id: 'x', version: 2, keep: 0, items: [] })).status, 404);
    events.off('classpulse:ink', onInk);
    assert.deepEqual(sent, [[1, 0, 1], [2, 1, 1]]);
    assert.deepEqual((await call(ann, 'GET', `/sessions/${session.id}/current`)).body.page.ink.items, [one, two]);

    // A hidden drawing leaves the class screen and stays hidden when it is sent again
    const seen = [];
    const listen = e => seen.push(e.isHidden);
    events.on('classpulse:new_response', listen);
    await call(teacher, 'POST', `/responses/${d.responses[0].id}/hide`, {});
    await answer(ann, draw, { drawing: lines });
    events.off('classpulse:new_response', listen);
    assert.deepEqual(seen, [true]);
    [d] = (await board()).questionAggregates;
    assert.deepEqual([d.responses.length, d.hidden.length, d.hidden[0].student_name], [0, 1, 'ann']);

    // Drawings reach the class screen only when the teacher shows them
    assert.deepEqual((await board()).session.board_question_ids, []);
    assert.equal((await call(other, 'POST', `/sessions/${session.id}/board`, { question_id: draw.id, show: true })).status, 404);
    assert.equal((await call(ann, 'POST', `/sessions/${session.id}/board`, { question_id: draw.id, show: true })).status, 403);
    for (let i = 0; i < 2; i++) await call(teacher, 'POST', `/sessions/${session.id}/board`, { question_id: draw.id, show: true });
    assert.deepEqual((await board()).session.board_question_ids, [draw.id]);
    assert.deepEqual((await call(teacher, 'POST', `/sessions/${session.id}/board`, { question_id: draw.id, show: false })).body.board_question_ids, []);

    // The kind can't change under answers that were given
    assert.equal((await call(teacher, 'PUT', `/questions/${number.id}`, { question_type: 'draw' })).status, 409);
    const fresh = (await add('draw')).body;
    assert.equal((await call(teacher, 'PUT', `/questions/${fresh.id}`, { question_type: 'poll', options: [{ text: 'A' }] })).body.options.length, 1);
    assert.equal((await call(teacher, 'PUT', `/questions/${fresh.id}`, { question_type: 'number' })).body.options.length, 0);

    // Drawing turned off by the school
    drawing('false');
    assert.equal((await add('draw')).status, 403);
    assert.equal((await answer(bob, draw, { drawing: lines })).status, 403);
    assert.equal((await call(bob, 'GET', `/sessions/${session.id}/current`)).body.page.questions[0].turned_off, true);

    const report = (await call(teacher, 'GET', `/sessions/${session.id}/report`)).body;
    assert.equal(report.questions.length, 4);
    assert.equal(report.questions.find(q => q.question_type === 'number').points, 3);
    assert.deepEqual(report.questions.find(q => q.question_type === 'number').responses.map(r => r.is_right), [false, true]);
    const { REPORT_TYPES } = require('../src/services/reports');
    if (REPORT_TYPES) assert.ok((await REPORT_TYPES.classpulse_session.generate({ session_id: session.id })).pdfBuffer.length > 1000);
  } finally {
    await query('DELETE FROM classpulse_sessions WHERE teacher_id = ANY($1)', [ids]);
    await query('DELETE FROM classpulse_lessons WHERE teacher_id = ANY($1)', [ids]);
    await query('DELETE FROM users WHERE id = ANY($1)', [ids]);
    server.close();
  }
});

test('made-up students in a practice run send answers that a real student could', () => {
  const { madeUpAnswer } = require('../src/services/classpulseClass');
  const options = [{ id: 'a', is_correct: true }, { id: 'b', is_correct: false }];
  const settings = { number: { answer: 212, margin: 1 }, drag: { markers: ['Rain', 'Snow'] }, short_answer: { max_chars: 50, accept: ['evaporation'] } };
  for (const kind of Object.keys(KINDS)) {
    const question = { question_type: kind, settings: settings[kind], option_ids: ['a', 'b'], right_ids: ['a'] };
    const right = [0, 1, 2, 3, 4, 5, 6, 7].map(nth => {
      const made = madeUpAnswer(question, options, nth);
      const { text_value, option_ids, numeric_value, drawing_data } = made;
      const read = readAnswer(question, { text_value, option_ids, numeric_value, drawing: parseDrawing(drawing_data) });
      assert.equal(read.error, undefined, kind);
      assert.equal(read.response_type, made.response_type);
      return isRight(question, made);
    });
    if (['number', 'multiple_choice'].includes(kind)) assert.deepEqual(right.filter(Boolean).length, 6, kind);
  }
});
