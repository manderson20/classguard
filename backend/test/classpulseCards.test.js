// Flashcards in ClassPulse: the set, what students may do, the quiz and a practice run.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

test('a class practices a set of flashcards', { skip: !HAS_DB }, async t => {
  const { query } = require('../src/db');
  const app = express();
  app.use(express.json());
  app.use('/classpulse', require('../src/routes/classpulse'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  t.after(() => server.close());
  const person = async (name, role) => {
    const { rows: [u] } = await query('INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id', [`${name}-${Date.now()}@s.example`, name, role]);
    t.after(() => query('DELETE FROM users WHERE id = $1', [u.id]));
    return { id: u.id, token: jwt.sign({ userId: u.id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const call = async (who, method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/classpulse${path}`, {
      method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}` } });
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };
  const [teacher, other, ann, bob, eve] = await Promise.all([['teacher', 'teacher'], ['other', 'teacher'], ['ann', 'student'], ['bob', 'student'], ['eve', 'student']].map(p => person(...p)));
  t.after(() => query('DELETE FROM classpulse_sessions WHERE teacher_id = $1', [teacher.id]));

  // The set
  const set = (await call(teacher, 'POST', '/lessons', { title: 'Words', kind: 'cards' })).body;
  const save = (who, cards) => call(who, 'PUT', `/lessons/${set.id}/cards`, { cards });
  assert.equal((await save(other, [])).status, 403);
  assert.equal((await call(teacher, 'POST', `/lessons/${set.id}/quiz`)).status, 400);
  const [rain, snow] = (await save(teacher, [{ term: ' Rain ', meaning: 'Water\nthat falls' }, { term: 'Snow', meaning: 'Ice that falls' }, { term: ' ', meaning: '' }])).body;
  assert.deepEqual([rain.term, rain.meaning], ['Rain', 'Water that falls']);
  const moved = (await save(teacher, [{ ...snow, meaning: 'Frozen water' }, rain, { term: 'Hail', meaning: 'Balls of ice' }])).body;
  assert.deepEqual(moved.map(c => c.term), ['Snow', 'Rain', 'Hail']);
  assert.deepEqual([moved[0].id, moved[1].id], [snow.id, rain.id]);
  const edited = (await call(teacher, 'PUT', `/lessons/${set.id}`, { title: 'Words', term_language: 'es', meaning_language: 'x<y' })).body;
  assert.deepEqual([edited.term_language, edited.meaning_language], ['es', 'en-US']);

  // The class
  const session = (await call(teacher, 'POST', '/sessions/start', { lesson_id: set.id })).body;
  for (const s of [ann, bob]) await call(s, 'POST', `/join/${session.join_code}`, {});
  const at = `/sessions/${session.id}`;
  const view = async who => (await call(who, 'GET', `${at}/cards`)).body;
  const mark = (who, card, known) => call(who, 'POST', `${at}/cards/${card.id}`, { known });
  assert.equal((await call(eve, 'GET', `${at}/cards`)).status, 404);
  assert.equal((await mark(ann, rain, false)).status, 204);
  assert.equal((await mark(ann, rain, true)).status, 204);
  assert.equal((await mark(bob, rain, false)).status, 204);
  assert.equal((await mark(bob, { id: 'x' }, true)).status, 404);
  assert.deepEqual((await view(ann)).cards.map(c => c.known), [null, true, null]);

  // Examples: on the card once the teacher puts them there, without a name
  const write = (who, card, body) => call(who, 'PUT', `${at}/cards/${card.id}/example`, body);
  assert.equal((await call(ann, 'POST', `${at}/cards-step`, { step: 'examples' })).status, 403);
  assert.equal((await call(teacher, 'POST', `${at}/cards-step`, { step: 'examples' })).body.step, 'examples');
  assert.equal((await write(ann, snow, { words: ' ' })).status, 400);
  assert.equal((await write(ann, snow, { words: 'x'.repeat(900) })).status, 204);
  assert.equal((await write(bob, rain, { drawing: { items: [{ c: 1, p: [1, 2, 3, 4] }] } })).status, 204);
  const seen = await view(bob);
  assert.equal(seen.step, 'examples');
  assert.notEqual(seen.write_first, rain.id);
  assert.equal(seen.cards[0].examples.length, 0);
  let board = (await call(teacher, 'GET', `${at}/dashboard`)).body.cards;
  assert.deepEqual(board.list.map(c => [c.known, c.missed]), [[0, 0], [1, 2], [0, 0]]);
  const [example] = board.list[0].examples;
  assert.deepEqual([example.words.length, example.name, example.shown], [200, 'ann', false]);
  assert.equal((await call(other, 'POST', `${at}/examples/${example.id}`, { shown: true })).status, 404);
  assert.equal((await call(teacher, 'POST', `${at}/examples/${example.id}`, { shown: true })).status, 200);
  assert.deepEqual(Object.keys((await view(bob)).cards[0].examples[0]), ['words', 'drawing']);
  await write(ann, snow, { words: 'Another one' });
  assert.equal((await view(bob)).cards[0].examples.length, 0); // the teacher looks at a new one again

  // Afterwards
  await call(teacher, 'POST', `${at}/end`, {});
  assert.deepEqual(await view(ann), { ended: true });
  assert.equal((await mark(ann, rain, false)).status, 409);
  const report = (await call(teacher, 'GET', `${at}/report`)).body;
  assert.deepEqual([report.participation.responded, report.total_responses, report.cards.known_by[ann.id]], [2, 2, 1]);
  const last = (await call(teacher, 'GET', `/lessons/${set.id}`)).body.last_time;
  assert.deepEqual([last.students, last.known[rain.id]], [2, 1]);

  // A quiz: one right choice each, and wrong ones from the other cards
  const quiz = (await call(teacher, 'GET', `/lessons/${(await call(teacher, 'POST', `/lessons/${set.id}/quiz`)).body.id}`)).body;
  assert.deepEqual([quiz.kind, quiz.pages.length], ['slides', 3]);
  for (const [i, page] of quiz.pages.entries()) {
    const { options } = page.questions[0];
    assert.equal(options.length, 3);
    assert.deepEqual(options.filter(o => o.is_correct).map(o => o.text), [moved[i].meaning]);
  }

  // A copy has the cards too
  const copy = (await call(teacher, 'POST', `/lessons/${set.id}/duplicate`)).body;
  assert.deepEqual([copy.kind, copy.term_language, copy.cards.map(c => c.term)], ['cards', 'es', ['Snow', 'Rain', 'Hail']]);

  // A practice run: eight made-up students, one example each, and every card
  const practice = (await call(teacher, 'POST', '/sessions/start', { lesson_id: set.id, practice: true })).body;
  const next = async () => (await call(teacher, 'POST', `/sessions/${practice.id}/practice-answer`, {})).body.left;
  assert.equal(await next(), 23);
  await call(teacher, 'POST', `/sessions/${practice.id}/cards-step`, { step: 'examples' });
  for (let left = 7; left >= 0; left--) assert.equal(await next(), left);
  assert.equal(await next(), 0);
  board = (await call(teacher, 'GET', `/sessions/${practice.id}/dashboard`)).body.cards;
  assert.equal(board.list.reduce((n, c) => n + c.examples.length, 0), 8);
  assert.ok(board.list[0].examples[0].name);
  await call(teacher, 'POST', `/sessions/${practice.id}/end`, {});
  assert.equal((await call(teacher, 'GET', `/lessons/${set.id}`)).body.last_time.students, 2);
});
