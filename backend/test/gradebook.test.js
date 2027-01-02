// The ClassPulse gradebook: what counts, who sees it, and that a lesson that was
// taught stays as it was.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { cleanSettings, cleanPoints, scoreOf, isRight, readAnswer, readWork } = require('../src/services/classpulseAnswers');

test('several right choices, with and without partial credit', () => {
  const q = { question_type: 'multiple_choice', points: 4, right_ids: ['a', 'b'], settings: cleanSettings('multiple_choice', { pick_all: true, partial: true, odd: 1 }) };
  assert.deepEqual(q.settings, { pick_all: true, partial: true });
  const score = (ids, settings = q.settings) => scoreOf({ ...q, settings }, { option_ids: ids, tries: 1 });
  assert.deepEqual([score(['a', 'b']), score(['a']), score(['a', 'c']), score(['a', 'b', 'c']), score(['c'])], [4, 2, 0, 2, 0]);
  assert.deepEqual([score(['a'], { pick_all: true }), score(['b', 'a'], { pick_all: true })], [0, 4]);
  assert.equal(score(['b'], {}), 4); // one of the right ones is enough without it
  assert.deepEqual(readAnswer({ ...q, option_ids: ['a', 'b', 'c'] }, { option_ids: ['a', 'b'] }).option_ids, ['a', 'b']);
  assert.deepEqual(readAnswer({ ...q, settings: {}, option_ids: ['a', 'b'] }, { option_ids: ['a', 'b'] }).option_ids, ['a']);
});

test('question settings: only what belongs to a kind, and only what is on', () => {
  const all = { required: true, extra: true, show_work: true, rubric: [{ text: ' Names ', points: '2' }, { text: '', points: 1 }, { text: 'Order', points: 1.5 }] };
  assert.deepEqual(cleanSettings('poll', all), { multiple: false, required: true });
  assert.deepEqual(cleanSettings('number', all), { required: true, extra: true, show_work: true });
  const draw = cleanSettings('draw', all);
  assert.deepEqual(draw, { required: true, extra: true, rubric: [{ text: 'Names', points: 2 }, { text: 'Order', points: 1.5 }] });
  assert.equal(cleanPoints('draw', 9, draw), 3.5);
  const text = cleanSettings('short_answer', { accept: ['Ohio'], case_sensitive: true });
  assert.deepEqual([isRight({ question_type: 'short_answer', settings: text }, { text_value: 'ohio' }), isRight({ question_type: 'short_answer', settings: text }, { text_value: ' Ohio.' })], [false, true]);
  assert.deepEqual(readWork({ show_work: true }, { note: ' 3 + 4 ', drawing: { items: [{ c: 9, p: [1, 2, 3, 4] }] } }), { note: '3 + 4', drawing: { items: [{ c: 4, p: [1, 2, 3, 4] }] } });
  assert.equal(readWork({}, { note: 'x' }), null);
  assert.equal(readWork({ show_work: true }, { note: ' ' }), null);
});

test('the gradebook of a class', { skip: !HAS_DB && 'needs a database' }, async (t) => {
  const { query } = require('../src/db');
  const app = express();
  app.use(express.json());
  for (const [at, file] of [['/classpulse', 'classpulse'], ['/gradebook', 'gradebook'], ['/lesson-notes', 'lessonNotes'], ['/my-lesson', 'myLesson']]) app.use(at, require(`../src/routes/${file}`));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  t.after(() => server.close());
  const person = async (name, role) => {
    const { rows: [u] } = await query('INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id', [`${name}-${Date.now()}@g.example`, name, role]);
    return { id: u.id, token: jwt.sign({ userId: u.id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const call = async (who, method, at, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${at}`, { method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}` } });
    const json = res.headers.get('content-type')?.includes('json');
    return { status: res.status, type: res.headers.get('content-type'), body: json ? await res.json() : await res.text() };
  };
  const [teacher, other, ann, bob, cat] = await Promise.all([['Teacher', 'teacher'], ['Other', 'teacher'], ['Ann', 'student'], ['Bob', 'student'], ['=Cat', 'student']].map(p => person(...p)));
  const made = async name => (await query('INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [name, teacher.id])).rows[0].id;
  const [one, two] = [await made('Period 1'), await made('Period 2')];
  for (const s of [ann, bob, cat]) await query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [one, s.id]);
  await query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [two, cat.id]);
  t.after(async () => {
    await query('DELETE FROM classpulse_sessions WHERE teacher_id = $1', [teacher.id]);
    await query('DELETE FROM classpulse_lessons WHERE teacher_id = $1', [teacher.id]);
    await query('DELETE FROM classes WHERE teacher_id = $1', [teacher.id]);
    await query('DELETE FROM users WHERE id = ANY($1)', [[teacher, other, ann, bob, cat].map(p => p.id)]);
  });

  const lesson = (await call(teacher, 'POST', '/classpulse/lessons', { title: 'Water' })).body;
  const page = (await call(teacher, 'POST', `/classpulse/lessons/${lesson.id}/pages`, { title: 'Rain', body: 'Rain falls' })).body;
  const ask = async (question_type, more) => (await call(teacher, 'POST', `/classpulse/pages/${page.id}/questions`, { question_type, prompt: `A ${question_type}`, ...more })).body;
  const choice = await ask('multiple_choice', { points: 5, options: [{ text: 'Clouds', is_correct: true }, { text: 'Rivers' }] });
  const essay = await ask('short_answer', { settings: { show_work: true, rubric: [{ text: 'Steps', points: 2 }, { text: 'Words', points: 1 }] } });
  const bonus = await ask('number', { points: 2, settings: { answer: 4, extra: true } });
  const never = await ask('number', { points: 50, settings: { answer: 1 } });
  const begin = async (class_id, ...who) => {
    const s = (await call(teacher, 'POST', '/classpulse/sessions/start', { lesson_id: lesson.id, class_id })).body;
    for (const p of who) await call(p, 'POST', `/classpulse/join/${s.join_code}`, {});
    return { id: s.id, answer: (p, q, body) => call(p, 'POST', `/classpulse/sessions/${s.id}/response`, { question_id: q.id, ...body }), end: () => call(teacher, 'POST', `/classpulse/sessions/${s.id}/end`, {}) };
  };
  const s1 = await begin(one, ann, bob);
  await s1.answer(ann, choice, { option_ids: [choice.options[0].id] });
  await s1.answer(ann, essay, { text_value: 'It rises', work: { note: 'I drew it' } });
  await s1.answer(ann, bonus, { numeric_value: 4 });
  await s1.answer(bob, choice, { option_ids: [choice.options[1].id] });
  const grid = async (id = s1.id) => (await call(teacher, 'GET', `/gradebook/sessions/${id}`)).body;
  const row = (l, who) => l.students.find(s => s.id === who.id);

  await t.test('while it runs, nothing missing counts as 0 yet', async () => {
    const live = await grid();
    assert.deepEqual(row(live, bob).cells.map(c => c?.state ?? null), ['wrong', null, null, null]);
    assert.deepEqual([row(live, bob).earned, row(live, bob).of], [0, 5]);
  });
  await s1.end();

  await t.test('what counts after the lesson', async () => {
    const l = await grid();
    assert.deepEqual(l.questions.map(q => q.points), [5, 3, 2, 50]);
    assert.deepEqual(row(l, ann).cells.map(c => c?.state ?? null), ['right', 'grade', 'right', null]); // nobody was asked the last one
    assert.deepEqual([row(l, ann).earned, row(l, ann).of, row(l, ann).to_grade], [7, 5, 1]); // extra credit on top
    assert.equal(row(l, ann).cells[1].answer.work.note, 'I drew it');
    assert.deepEqual(row(l, bob).cells.map(c => c?.state ?? null), ['wrong', 'none', 'none', null]);
    assert.deepEqual([row(l, bob).earned, row(l, bob).of], [0, 8]);
    assert.deepEqual([row(l, cat).absent, row(l, cat).of], [true, 0]);
    assert.equal(l.points, 8);
  });

  await t.test('grading by hand, leaving out, and back', async () => {
    const give = (who, student, body) => call(who, 'PUT', `/gradebook/sessions/${s1.id}/scores`, { question_id: essay.id, student_id: student.id, ...body });
    assert.equal((await give(other, ann, { score: 1 })).status, 404);
    assert.equal((await give(ann, ann, { score: 3 })).status, 403);
    assert.equal((await give(teacher, other, { score: 1 })).status, 404);
    for (const score of [4, -1, 'x', '', null]) assert.equal((await give(teacher, ann, { score })).status, 400, String(score));
    assert.equal((await give(teacher, ann, { rubric: [2, 9], note: ' Good ' })).status, 204);
    let l = await grid();
    assert.deepEqual([row(l, ann).cells[1].score, row(l, ann).cells[1].state, row(l, ann).cells[1].note, row(l, ann).cells[1].rubric], [3, 'right', 'Good', [2, 1]]);
    assert.equal(l.to_grade, 0);
    assert.deepEqual((await call(ann, 'GET', '/my-lesson')).body.feedback.map(f => [f.title, f.prompt, f.note]), [['Water', 'A short_answer', 'Good']]);
    await give(teacher, bob, { left_out: true });
    l = await grid();
    assert.equal(row(l, bob).of, 5);
    await give(teacher, bob, { reset: true });
    assert.equal(row(await grid(), bob).of, 8);
  });

  await t.test('a lesson that was taught stays as it was', async () => {
    const before = await grid();
    await call(teacher, 'PUT', `/classpulse/questions/${choice.id}`, { prompt: 'New words', points: 1, options: [{ id: choice.options[0].id, text: 'Clouds' }, { id: choice.options[1].id, text: 'Rivers', is_correct: true }] });
    await call(teacher, 'DELETE', `/classpulse/questions/${bonus.id}`);
    await call(teacher, 'PUT', `/classpulse/lessons/${lesson.id}`, { title: 'Water 2' });
    assert.deepEqual(await grid(), before);
    const { body: report } = await call(teacher, 'GET', `/classpulse/sessions/${s1.id}/report`);
    assert.deepEqual([report.session.lesson_title, report.questions.length, report.questions[0].prompt], ['Water', 3, 'A multiple_choice']);
  });

  const s2 = await begin(two, cat);
  await s2.answer(cat, choice, { option_ids: [choice.options[1].id] }); // right after the change
  await s2.end();

  await t.test('the whole class, over several lessons', async () => {
    const { body: b } = await call(teacher, 'GET', `/gradebook?class_id=${one}`);
    assert.deepEqual([b.lessons.length, b.lessons[0].title, b.students.map(s => s.name)], [1, 'Water', ['=Cat', 'Ann', 'Bob']]);
    assert.deepEqual([b.students[0].scores[0], b.students[0].percent, b.students[1].percent], [null, null, 125]);
    assert.equal((await call(teacher, 'GET', `/gradebook?class_id=${one}&to=2020-01-01`)).body.lessons.length, 0);
    assert.equal((await call(other, 'GET', `/gradebook?class_id=${one}`)).body.lessons.length, 0);
    assert.equal((await call(ann, 'GET', `/gradebook?class_id=${one}`)).status, 403);
    const { body: c } = await call(teacher, 'GET', '/gradebook/choices');
    assert.deepEqual([c.classes.map(x => x.name), c.lessons.map(x => [x.title, x.class_ids.length])], [['Period 1', 'Period 2'], [['Water 2', 2]]]);
  });

  await t.test('sections beside each other', async () => {
    const { body: c } = await call(teacher, 'GET', `/gradebook/compare?lesson_id=${lesson.id}`);
    assert.deepEqual(c.sections.map(s => [s.name, s.students]), [['Period 1', 2], ['Period 2', 1]]);
    const q = c.questions.find(x => x.id === choice.id);
    assert.deepEqual([q.prompt, q.sections.map(s => s.options.map(o => o.percent))], ['New words', [[50, 50], [0, 100]]]);
    assert.deepEqual(q.sections.map(s => s.percent), [50, 100]); // each by what was right then
    assert.equal(c.questions.some(x => x.id === never.id), false);
    assert.equal(c.questions.find(x => x.id === essay.id).all.percent, 100); // graded by hand counts here too
    assert.equal((await call(other, 'GET', `/gradebook/compare?lesson_id=${lesson.id}`)).body.questions.length, 0);
    const { body: had } = await call(teacher, 'GET', `/gradebook/lessons/${lesson.id}/sections`);
    assert.deepEqual(had.map(s => [s.name, s.session.status]), [['Period 1', 'ended'], ['Period 2', 'ended']]);
  });

  await t.test('export', async () => {
    for (const [view, rest, words] of [['class', `class_id=${one}`, 'Water, '], ['lesson', `session_id=${s1.id}`, 'Absent'], ['compare', `lesson_id=${lesson.id}`, '"Rivers (right answer)","67%","50%","100%"']]) {
      const file = await call(teacher, 'GET', `/gradebook/export.csv?view=${view}&${rest}`);
      assert.match(file.type, /csv/);
      assert.ok(file.body.includes(words), file.body);
      if (view !== 'compare') assert.ok(file.body.includes(`"'=Cat"`)); // never a formula
    }
    assert.equal((await call(other, 'GET', `/gradebook/export.csv?view=lesson&session_id=${s1.id}`)).status, 404);
    assert.equal((await call(other, 'POST', '/gradebook/google-sheet', { view: 'lesson', session_id: s1.id })).status, 404);
  });

  await t.test('slides as notes: for the whole class, without questions', async () => {
    const at = `/lesson-notes/${s1.id}`;
    assert.equal((await call(ann, 'GET', at)).status, 404);
    assert.equal((await call(ann, 'GET', `${at}/setup`)).status, 403);
    assert.equal((await call(other, 'PUT', at, { page_ids: [page.id] })).status, 404);
    assert.equal((await call(teacher, 'PUT', at, { page_ids: ['x'] })).status, 400);
    await call(teacher, 'PUT', `/classpulse/sessions/${s1.id}/ink`, {});
    assert.equal((await call(teacher, 'PUT', at, { page_ids: [page.id] })).status, 204);
    const { body: notes } = await call(cat, 'GET', at); // was absent
    assert.deepEqual([notes.title, notes.pages.length, Object.keys(notes.pages[0]).sort()], ['Water', 1, ['body', 'id', 'image_url', 'ink', 'title']]);
    assert.ok(!JSON.stringify(notes).includes('multiple_choice'));
    assert.match((await call(cat, 'GET', `${at}/pdf`)).body, /^%PDF/);
    assert.deepEqual((await call(cat, 'GET', '/my-lesson')).body.notes.map(n => n.title), ['Water']);
    await call(teacher, 'DELETE', `/classpulse/lessons/${lesson.id}`);
    assert.equal((await call(cat, 'GET', at)).body.pages.length, 1); // also without the lesson
    assert.equal(row(await grid(), ann).earned, 8 + 2);
    await call(teacher, 'DELETE', at);
    assert.equal((await call(cat, 'GET', at)).status, 404);
  });
});
