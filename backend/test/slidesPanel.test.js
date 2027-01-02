/* global Response */
// Questions that were added with the ClassGuard panel in Google Slides.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
process.env.SCREENSHOT_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'panel-'));

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const express = require('express');
const jwt = require('jsonwebtoken');
const { google } = require('googleapis');
const settings = require('./helpers/ownSettings')({ google_service_account_json: JSON.stringify({ client_email: 'x@example.org', private_key: 'x' }), extension_public_url: 'https://classguard.example.org' });
const { query } = require('../src/db');
const { LABEL, questionOf, files } = require('../src/services/slidesPanel');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const slide = (objectId, q) => ({ objectId, ...(q && { pageElements: [{ title: 'Picture' }, { title: LABEL, description: typeof q === 'string' ? q : JSON.stringify(q) }] }) });
const choice = (...words) => words.map(w => ({ text: w.replace(/^\*/, ''), right: w.startsWith('*') }));
const capital = { version: 1, kind: 'multiple_choice', prompt: 'Capital of France?', points: 2, choices: choice('*Paris', 'Rome') };

test('only a proper question is read', () => {
  assert.equal(questionOf(slide('a')), null);
  const { kind, prompt, options, points } = questionOf(slide('a', capital));
  assert.deepEqual([kind, prompt, points, options.map(o => [o.text, o.is_correct])], ['multiple_choice', 'Capital of France?', 2, [['Paris', true], ['Rome', false]]]);
  assert.deepEqual(questionOf(slide('a', { kind: 'number', prompt: 'Two?', answer: 2, margin: 0.5 })).settings, { answer: 2, margin: 0.5 });
  for (const wrong of ['{', 'null', '[]', { ...capital, kind: 'toString' }, { ...capital, kind: 'exit_ticket' }, { ...capital, prompt: ' ' }, { ...capital, choices: choice('One') }, { ...capital, choices: 'x' }, { ...capital, prompt: 'x'.repeat(30_000) }]) {
    assert.deepEqual(questionOf(slide('a', wrong)), { skip: true });
  }
  assert.deepEqual(questionOf(slide('a', { kind: 'draw', prompt: 'Draw' }), false), { skip: true });
});

test('the script writes the label that ClassGuard reads', () => {
  const made = [];
  const shape = () => {
    const s = { getTitle: () => s.title, getDescription: () => s.description, setTitle: v => { s.title = v; return s; }, setDescription: v => { s.description = v; return s; },
      getFill: () => ({ setSolidFill() {} }), getBorder: () => ({ setTransparent() {} }), remove: () => made.splice(made.indexOf(s), 1),
      getText: () => ({ setText() {}, getTextStyle: () => { const t = { setFontSize: () => t, setForegroundColor: () => t }; return t; } }) };
    return s;
  };
  const one = { getObjectId: () => 'a', getShapes: () => made, insertShape: (kind, left) => { assert.ok(left > 720); made.push(shape()); return made.at(-1); } };
  const deck = { getSlideById: id => (id === 'a' ? one : null), getPageWidth: () => 720, getSlides: () => [one], getSelection: () => ({ getCurrentPage: () => ({ getPageType: () => 'SLIDE', asSlide: () => one }) }) };
  const script = { SlidesApp: { getActivePresentation: () => deck, ShapeType: {}, PageType: { SLIDE: 'SLIDE' } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/assets/slides-panel/Code.gs'), 'utf8'), script);
  script.save('a', capital, 'words');
  script.save('a', { ...capital, points: 3 }, 'words');
  assert.equal(made.length, 1);
  assert.equal(questionOf({ pageElements: made }).points, 3);
  assert.equal(script.current().number, 1);
  assert.equal(script.current().question.prompt, capital.prompt);
  assert.throws(() => script.save('gone', capital, ''), /isn’t in the presentation/);
  script.remove('a');
  assert.equal(script.current().question, null);
});

test('a lesson from a presentation with questions, and its updates', { skip: !HAS_DB }, async t => {
  let deck = [slide('a', capital), slide('b'), slide('c', { kind: 'nonsense', prompt: 'x' })];
  const DECK = 'presentation-0000000001';
  t.mock.method(google, 'slides', () => ({ presentations: {
    get: async () => ({ data: { title: 'Europe', slides: deck } }), pages: { getThumbnail: async () => ({ data: { contentUrl: 'x' } }) } } }));
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, ...rest) => (url === 'x' ? new Response(PNG) : realFetch(url, ...rest)));
  const add = async (email, role) => (await query(
    'INSERT INTO users (email, full_name, role) VALUES ($1, $1, $2) ON CONFLICT (email) DO UPDATE SET role = EXCLUDED.role RETURNING id', [email, role])).rows[0].id;
  const teacher = await add('panel-teacher@example.org', 'teacher'), student = await add('panel-student@example.org', 'student');
  t.after(() => query('DELETE FROM users WHERE id = ANY($1)', [[teacher, student]]));

  const app = express().use(express.json()).use('/classpulse', require('../src/routes/classpulse'));
  const server = app.listen(0); t.after(() => server.close());
  const ask = async (who, method, url, body) => {
    const res = await realFetch(`http://127.0.0.1:${server.address().port}/classpulse${url}`, { method, body: body && JSON.stringify(body),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt.sign({ userId: who, role: who === student ? 'student' : 'teacher', email: 'panel-teacher@example.org' }, process.env.JWT_SECRET)}` } });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const open = (who = teacher, id = DECK) => ask(who, 'POST', '/open-slides', { presentation_id: id });
  const look = async id => (await ask(teacher, 'GET', `/lessons/${id}`)).body;

  assert.equal((await open(student)).status, 403);
  assert.equal((await open(teacher, '../x')).status, 400);
  const first = await open();
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.deepEqual(first.body.skipped, [3]);
  const { id } = first.body;
  let lesson = await look(id);
  assert.equal(lesson.title, 'Europe');
  assert.deepEqual(lesson.pages.map(p => p.questions.length), [1, 0, 0]);
  const [question] = lesson.pages[0].questions;
  const paris = question.options[0].id;

  // Set in ClassGuard: tries and required. A question of its own on slide 2
  await ask(teacher, 'PUT', `/questions/${question.id}`, { settings: { required: true }, tries: 3 });
  await ask(teacher, 'POST', `/pages/${lesson.pages[1].id}/questions`, { question_type: 'poll', prompt: 'Mine', options: choice('A', 'B') });
  deck = [slide('a', { ...capital, points: undefined, choices: choice('Madrid', '*Paris', 'Rome') }), slide('b', capital)];
  const second = await open();
  assert.equal(second.body.id, id);
  assert.deepEqual([second.body.updated.questions, second.body.updated.skipped], [1, [2]]);
  lesson = await look(id);
  const [now] = lesson.pages[0].questions;
  assert.deepEqual([now.id, now.tries, now.settings.required, Number(now.points)], [question.id, 3, true, 2]);
  assert.equal(now.options.find(o => o.is_correct).id, paris);
  assert.equal(lesson.pages[1].questions[0].prompt, 'Mine');
  assert.equal((await open()).body.updated.questions, 0);

  // Answered: another kind or removing it there leaves it
  const { rows: [{ id: session }] } = await query("INSERT INTO classpulse_sessions (lesson_id, teacher_id, join_code, status) VALUES ($1, $2, 'PANELX', 'ended') RETURNING id", [id, teacher]);
  const { rows: [answer] } = await query("INSERT INTO classpulse_responses (session_id, question_id, student_id, response_type) VALUES ($1, $2, $3, 'choice') RETURNING id", [session, now.id, student]);
  deck = [slide('a', { kind: 'draw', prompt: 'Draw' }), slide('b')];
  assert.deepEqual((await open()).body.updated.skipped, [1]);
  deck = [slide('a'), slide('b')];
  assert.deepEqual((await open()).body.updated.skipped, [1]);
  await query('DELETE FROM classpulse_responses WHERE id = $1', [answer.id]);
  assert.equal((await open()).body.updated.questions, 1);
  lesson = await look(id);
  assert.deepEqual(lesson.pages.map(p => p.questions.length), [0, 1, 0]);

  // Students in it: opens without a change
  await query("UPDATE classpulse_sessions SET status = 'active' WHERE id = $1", [session]);
  assert.deepEqual((await open()).body, { id, busy: true });
  await query('DELETE FROM classpulse_sessions WHERE id = $1', [session]);

  // Google not answering leaves no empty lesson
  deck = [];
  assert.equal((await open(teacher, 'presentation-0000000002')).status, 502);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM classpulse_lessons WHERE teacher_id = $1', [teacher])).rows[0].n, 1);

  const made = await files();
  assert.deepEqual(made.files.map(f => f.name), ['appsscript.json', 'Code.gs', 'Panel.html']);
  assert.match(made.files[1].text, /var ADDRESS = 'https:\/\/classguard\.example\.org';/);
  settings.extension_public_url = "https://x.example.org/';bad()//";
  assert.match((await files()).files[1].text, /var ADDRESS = 'https:\/\/x\.example\.org';/);
});
