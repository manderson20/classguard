/* global Response */
// A lesson that is updated after its Google Slides presentation changed.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
process.env.SCREENSHOT_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'slides-'));

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const express = require('express');
const jwt = require('jsonwebtoken');
const { query } = require('../src/db');
const googleSlides = require('../src/services/googleSlides');
const { importPresentation, updateFromGoogle, resolveSlideImagePath } = googleSlides;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test('an update keeps the questions, the order and what is gone in Google Slides', { skip: !HAS_DB }, async (t) => {
  let deck = { a: 'one', b: 'two', c: 'three' }; // slide id: what is on it
  const google = { presentations: {
    get: async () => ({ data: { title: 'Deck', slides: Object.keys(deck).map(objectId => ({ objectId })) } }),
    pages: { getThumbnail: async ({ pageObjectId }) => ({ data: { contentUrl: deck[pageObjectId] } }) },
  } };
  t.mock.method(globalThis, 'fetch', async words => new Response(Buffer.concat([PNG, Buffer.from(words)])));
  const { rows: [{ id: teacher }] } = await query(
    "INSERT INTO users (email, full_name, role) VALUES ('slides-update@example.org', 'Slides Teacher', 'teacher') ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name RETURNING id");
  t.after(() => query('DELETE FROM users WHERE id = $1', [teacher]));
  const { rows: [{ id: lesson }] } = await query("INSERT INTO classpulse_lessons (teacher_id, title) VALUES ($1, 'Deck') RETURNING id", [teacher]);
  t.after(() => query('DELETE FROM classpulse_lessons WHERE id = $1', [lesson]));
  const look = async () => (await query('SELECT * FROM classpulse_pages WHERE lesson_id = $1 ORDER BY position', [lesson])).rows
    .map(p => ({ ...p, sees: p.image_url ? fs.readFileSync(resolveSlideImagePath(p.image_url)).subarray(8).toString() : p.title }));
  const sees = async () => (await look()).map(p => p.sees);
  const update = () => updateFromGoogle(null, lesson, google);

  await assert.rejects(update(), { status: 409 });
  await importPresentation(null, 'deck-1', lesson, google);
  await query("INSERT INTO classpulse_pages (lesson_id, position, title) VALUES ($1, 4, 'My own slide')", [lesson]);
  const [, b, c] = await look();
  await query("INSERT INTO classpulse_questions (page_id, question_type, prompt, position) VALUES ($1, 'draw', 'Draw', 1)", [b.id]);

  assert.deepEqual(await update(), { changed: 0, added: 0, questions: 0, skipped: [], gone: [] });

  deck = { z: 'zero', a: 'one', b: 'two, better', x: 'between', y: 'and more' }; // c is gone
  assert.deepEqual(await update(), { changed: 1, added: 3, questions: 0, skipped: [], gone: [{ id: c.id, number: 6 }] });
  assert.deepEqual(await sees(), ['zero', 'one', 'two, better', 'between', 'and more', 'three', 'My own slide']);
  const pages = await look();
  assert.deepEqual(pages.map(p => p.position), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(pages[2].id, b.id);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM classpulse_questions WHERE page_id = $1', [b.id])).rows[0].n, 1);
  assert.equal(fs.existsSync(resolveSlideImagePath(b.image_url)), true); // a class that had the lesson may still show it; the daily clean-up removes it if not

  // A lesson from before pages remembered their slide
  const forget = () => query('UPDATE classpulse_pages SET google_presentation_id = NULL, google_slide_id = NULL WHERE lesson_id = $1', [lesson]);
  await forget();
  await assert.rejects(update(), /no longer match/);
  deck = { z: 'zero', a: 'one', b: 'two', x: 'between', y: 'and more', n: 'three' };
  assert.deepEqual(await update(), { changed: 1, added: 0, questions: 0, skipped: [], gone: [] });

  // Google failing halfway changes nothing
  const before = await sees();
  deck = { ...deck, z: 'new' };
  globalThis.fetch.mock.mockImplementationOnce(async () => new Response('', { status: 500 }), globalThis.fetch.mock.callCount() + 2);
  await assert.rejects(update());
  assert.deepEqual(await sees(), before);
});

test('the update through the server, as the button asks for it', { skip: !HAS_DB }, async t => {
  let words = 'one';
  const google = { presentations: {
    get: async () => ({ data: { title: 'Deck', slides: [{ objectId: 'a' }] } }),
    pages: { getThumbnail: async () => ({ data: { contentUrl: 'x' } }) },
  } };
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, ...rest) => (url === 'x' ? Promise.resolve(new Response(Buffer.concat([PNG, Buffer.from(words)]))) : realFetch(url, ...rest)));
  // Everything is real except Google itself
  t.mock.method(googleSlides, 'importPresentation', (email, deck, lesson) => importPresentation(email, deck, lesson, google));
  t.mock.method(googleSlides, 'updateFromGoogle', (email, lesson) => updateFromGoogle(email, lesson, google));

  const app = express();
  app.use(express.json());
  app.use('/classpulse', require('../src/routes/classpulse'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  t.after(() => server.close());
  const person = async name => {
    const { rows: [u] } = await query("INSERT INTO users (email, full_name, role) VALUES ($1, $2, 'teacher') RETURNING id", [`${name}-${Date.now()}@example.org`, name]);
    t.after(() => query('DELETE FROM users WHERE id = $1', [u.id]));
    return jwt.sign({ userId: u.id, role: 'teacher', email: 'x@example.org' }, process.env.JWT_SECRET, { expiresIn: '5m' });
  };
  const call = async (token, path, body = {}) => {
    const res = await realFetch(`http://127.0.0.1:${server.address().port}/classpulse${path}`, {
      method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
    return [res.status, await res.json()];
  };
  const [owner, other] = [await person('owner'), await person('other')];
  const [, lesson] = await call(owner, '/lessons', { title: 'Deck' });
  const update = token => call(token, `/lessons/${lesson.id}/update-slides`);

  assert.equal((await update(other))[0], 403);
  assert.deepEqual(await update(owner), [409, { error: 'This lesson has no slides from Google Slides' }]);
  assert.equal((await call(owner, `/lessons/${lesson.id}/import-slides`, { presentation_id: 'deck' }))[0], 201);
  words = 'better';
  const [status, result] = await update(owner);
  assert.deepEqual([status, result.changed, result.added, result.gone, result.pages.length], [200, 1, 0, [], 1]);
  const [, session] = await call(owner, '/sessions/start', { lesson_id: lesson.id });
  assert.match((await update(owner))[1].error, /End it first/);
  await call(owner, `/sessions/${session.id}/end`);
});
