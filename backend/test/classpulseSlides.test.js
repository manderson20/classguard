// A lesson that is updated after its Google Slides presentation changed.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
process.env.SCREENSHOT_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'slides-'));

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { query } = require('../src/db');
const { importPresentation, updateFromGoogle, resolveSlideImagePath } = require('../src/services/googleSlides');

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

  assert.deepEqual(await update(), { changed: 0, added: 0, gone: [] });

  deck = { z: 'zero', a: 'one', b: 'two, better', x: 'between', y: 'and more' }; // c is gone
  assert.deepEqual(await update(), { changed: 1, added: 3, gone: [{ id: c.id, number: 6 }] });
  assert.deepEqual(await sees(), ['zero', 'one', 'two, better', 'between', 'and more', 'three', 'My own slide']);
  const pages = await look();
  assert.deepEqual(pages.map(p => p.position), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(pages[2].id, b.id);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM classpulse_questions WHERE page_id = $1', [b.id])).rows[0].n, 1);
  assert.equal(fs.existsSync(resolveSlideImagePath(b.image_url)), false);

  // A lesson from before pages remembered their slide
  const forget = () => query('UPDATE classpulse_pages SET google_presentation_id = NULL, google_slide_id = NULL WHERE lesson_id = $1', [lesson]);
  await forget();
  await assert.rejects(update(), /no longer match/);
  deck = { z: 'zero', a: 'one', b: 'two', x: 'between', y: 'and more', n: 'three' };
  assert.deepEqual(await update(), { changed: 1, added: 0, gone: [] });

  // Google failing halfway changes nothing
  const before = await sees();
  deck = { ...deck, z: 'new' };
  globalThis.fetch.mock.mockImplementationOnce(async () => new Response('', { status: 500 }), globalThis.fetch.mock.callCount() + 2);
  await assert.rejects(update());
  assert.deepEqual(await sees(), before);
});
