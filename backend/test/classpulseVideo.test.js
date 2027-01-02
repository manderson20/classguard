// Questions inside a video, and tries with points off.
/* global FormData, Blob */
process.env.JWT_SECRET ||= 'test-secret';
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
process.env.SCREENSHOT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'classpulse-video-'));
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const video = require('../src/services/classpulseVideo');
const { cleanTries, triesOf, worth, scoreOf } = require('../src/services/classpulseAnswers');
after(() => fs.rmSync(process.env.SCREENSHOT_DIR, { recursive: true, force: true }));

test('links of videos', () => {
  const youtube = { kind: 'youtube', id: 'abcdefghij_' };
  for (const link of ['https://www.youtube.com/watch?v=abcdefghij_&t=20', 'youtu.be/abcdefghij_?si=x', 'https://m.youtube.com/shorts/abcdefghij_', 'https://www.youtube-nocookie.com/embed/abcdefghij_']) assert.deepEqual(video.readLink(link), youtube, link);
  assert.deepEqual(video.readLink('https://vimeo.com/123456789'), { kind: 'vimeo', id: '123456789' });
  assert.deepEqual(video.readLink('https://vimeo.com/123456789/ab12cd34ef'), { kind: 'vimeo', id: '123456789', hash: 'ab12cd34ef' });
  assert.deepEqual(video.readLink('https://player.vimeo.com/video/123456789?h=ab12cd34ef'), { kind: 'vimeo', id: '123456789', hash: 'ab12cd34ef' });
  for (const link of ['', 'https://example.org/watch?v=abcdefghij_', 'https://youtube.com.example.org/watch?v=abcdefghij_', 'https://www.youtube.com/', 'javascript:alert(1)']) assert.equal(video.readLink(link), null, link);
});

test('only a player of our own can hold a video back', () => {
  const strict = { must_answer: true, no_skip: true, again_limit: 2 };
  for (const v of [{ kind: 'youtube' }, { kind: 'vimeo' }, { kind: 'vimeo', own_player: false }]) assert.deepEqual(video.cleanOptions(strict, v), { again: true, again_limit: null, must_answer: false, no_skip: false, show_right: 'last_try' });
  for (const v of [{ kind: 'file' }, { kind: 'vimeo', own_player: true }]) assert.deepEqual(video.cleanOptions(strict, v), { again: true, again_limit: 2, must_answer: true, no_skip: true, show_right: 'last_try' });
});

test('tries and points', () => {
  assert.deepEqual(cleanTries({ tries: '3', off_per_try: '2', lowest_score: '40' }, 10), { tries: 3, off_per_try: 2, lowest_score: 10 });
  assert.deepEqual(cleanTries({ tries: '', off_per_try: 2 }, 10), { tries: null, off_per_try: null, lowest_score: null });
  assert.equal(cleanTries({ tries: 1, off_per_try: 2 }, 10).off_per_try, null);
  const q = { question_type: 'number', settings: { answer: 4 }, points: 10, off_per_try: 4, lowest_score: 3, tries: 3 };
  assert.deepEqual([1, 2, 3].map(n => worth(q, n)), [10, 6, 3]);
  assert.equal(worth({ points: 10, off_per_try: 6 }, 3), 0);
  assert.equal(scoreOf(q, { numeric_value: 4, tries: 2 }), 6);
  assert.equal(scoreOf(q, { numeric_value: 5, tries: 1 }), 0);
  assert.equal(scoreOf({ ...q, settings: {} }, { numeric_value: 5, tries: 1 }), null);
  assert.deepEqual([triesOf(q, [], false), triesOf({ ...q, tries: null }, [], true), triesOf({ ...q, tries: null }, [], false), triesOf({ ...q, settings: {} }, [], true)], [3, 1, null, null]);
});

test('the key of an uploaded video is for one page and for a short time', () => {
  const now = Math.floor(Date.now() / 43_200_000);
  assert.ok(video.mayWatch('a', video.keyFor('a', now)) && video.mayWatch('a', video.keyFor('a', now - 1)));
  assert.ok(!video.mayWatch('b', video.keyFor('a', now)) && !video.mayWatch('a', video.keyFor('a', now - 2)) && !video.mayWatch('a', undefined));
});

// The start of a file, with the box that says what kind of video is inside
const file = kind => Buffer.concat([Buffer.from('\0\0\0\x18ftypisom\0\0\0\0isommp42', 'latin1'), Buffer.alloc(40), Buffer.from('\0\0\0\x60stsd\0\0\0\0\0\0\0\x01\0\0\0\x50', 'latin1'), Buffer.from(kind), Buffer.alloc(300, 7)]);

test('a class and students watch a video', { skip: !HAS_DB }, async t => {
  const { query } = require('../src/db');
  const { buildSessionReport } = require('../src/services/classpulse');
  const app = express();
  app.use(express.json());
  app.use('/classpulse', require('../src/routes/classpulse'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const person = async (name, role) => {
    const { rows: [u] } = await query('INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id', [`${name}-${Date.now()}@v.example`, name, role]);
    return { id: u.id, token: jwt.sign({ userId: u.id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const call = async (who, method, at, body) => {
    const form = body instanceof FormData;
    const res = await fetch(`${base}/classpulse${at}`, { method, body: form ? body : body && JSON.stringify(body), headers: { ...(!form && { 'Content-Type': 'application/json' }), Authorization: `Bearer ${who.token}` } });
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };
  const [teacher, other, ann, bob] = await Promise.all([['teacher', 'teacher'], ['other', 'teacher'], ['ann', 'student'], ['bob', 'student']].map(p => person(...p)));
  const { rows: old } = await query("SELECT key, value FROM settings WHERE key LIKE 'classpulse_v%'");
  const setting = (key, value) => query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, value]);
  t.after(async () => {
    await query("DELETE FROM settings WHERE key LIKE 'classpulse_v%'");
    for (const s of old) await setting(s.key, s.value);
    await query('DELETE FROM classpulse_sessions WHERE teacher_id = $1', [teacher.id]);
    await query('DELETE FROM classpulse_lessons WHERE teacher_id = $1', [teacher.id]);
    await query('DELETE FROM users WHERE id = ANY($1)', [[teacher, other, ann, bob].map(p => p.id)]);
  });
  await query("DELETE FROM settings WHERE key LIKE 'classpulse_v%'");

  const lesson = (await call(teacher, 'POST', '/lessons', { title: 'Water' })).body;
  const page = (await call(teacher, 'POST', `/lessons/${lesson.id}/pages`, {})).body;
  const upload = (kind, who = teacher) => { const form = new FormData(); form.append('file', new Blob([file(kind)]), 'My film.mov'); return call(who, 'POST', `/pages/${page.id}/video-file`, form); };

  await t.test('only the teacher of the lesson adds a video that browsers can play', async () => {
    assert.equal((await upload('avc1', other)).status, 403);
    assert.match((await upload('hvc1')).body.error, /HEVC/);
    await setting('classpulse_video_max_mb', '0');
    assert.equal((await upload('avc1')).status, 403);
    await setting('classpulse_video_max_mb', '5');
    assert.equal((await call(teacher, 'PUT', `/pages/${page.id}/video`, { link: 'https://example.org/film' })).status, 400);
    assert.equal((await call(teacher, 'PUT', `/pages/${page.id}/video`, { link: 'https://vimeo.com/123456789' })).status, 403);
    const { body: { video: made } } = await upload('avc1');
    assert.equal(made.title, 'My film');
    assert.equal(made.file, undefined);
    const { body: set } = await call(teacher, 'PUT', `/pages/${page.id}/video`, { duration: 100, options: { must_answer: true, again_limit: 1 } });
    assert.deepEqual([set.video.duration, set.video.options.must_answer, set.video.options.again_limit], [100, true, 1]);
    const part = await fetch(`${base}${made.src.replace('/api/v1', '')}`, { headers: { Range: 'bytes=4-7' } });
    assert.deepEqual([part.status, await part.text(), part.headers.get('content-type')], [206, 'ftyp', 'video/mp4']);
    assert.equal((await fetch(`${base}/classpulse/slide-video/${page.id}?key=1.x`)).status, 403);
    assert.deepEqual(fs.readdirSync(video.VIDEO_DIR).length, 1); // nothing left of the others
  });

  const ask = async (at, more) => (await call(teacher, 'POST', `/pages/${page.id}/questions`, { question_type: 'number', prompt: `At ${at}`, settings: { answer: 4 }, points: 10, at_seconds: at, ...more })).body;
  const last = await ask(undefined, { tries: 1 });
  const second = await ask(60, {});
  const first = await ask(20, { tries: 3, off_per_try: 4, lowest_score: 3 });
  const begin = async mode => {
    const s = (await call(teacher, 'POST', '/sessions/start', { lesson_id: lesson.id, mode })).body;
    for (const who of [ann, bob]) await call(who, 'POST', `/join/${s.join_code}`, {});
    const at = `/sessions/${s.id}`;
    return { id: s.id, at, view: async who => (await call(who, 'GET', `${at}/current`)).body.page, answer: (who, q, n) => call(who, 'POST', `${at}/response`, { question_id: q.id, numeric_value: n }),
      video: (body, who = teacher) => call(who, 'POST', `${at}/video`, { page_id: page.id, ...body }) };
  };

  await t.test('questions are in the order of the video, and no markers on it', async () => {
    const { body } = await call(teacher, 'GET', `/lessons/${lesson.id}`);
    assert.deepEqual(body.pages[0].questions.map(q => q.id), [first, second, last].map(q => q.id));
    assert.equal(body.videos_allowed.vimeo, false);
    assert.equal((await call(teacher, 'POST', `/pages/${page.id}/questions`, { question_type: 'drag', prompt: 'x' })).status, 400);
  });

  await t.test('together: one question at a time', async () => {
    const s = await begin();
    assert.deepEqual((await s.view(ann)).questions, []);
    assert.equal((await s.view(ann)).video.src, undefined);
    assert.equal((await s.answer(ann, first, 4)).status, 409);
    assert.equal((await s.video({ action: 'play' }, ann)).status, 403);
    assert.equal((await s.video({ action: 'play' }, other)).status, 404);
    assert.equal((await s.video({ action: 'play' })).body.command.n, 1);
    assert.equal((await s.video({ action: 'reached', question_id: first.id, at: 20 })).body.question_id, first.id);
    await s.video({ action: 'reached', question_id: second.id, at: 60 }); // the first one is still open
    assert.deepEqual((await s.view(ann)).questions.map(q => q.id), [first.id]);
    assert.equal(JSON.stringify(await s.view(ann)).includes('"answer"'), false);

    const wrong = (await s.answer(ann, first, 5)).body.result;
    assert.deepEqual([wrong.tries, wrong.done, wrong.right, wrong.worth], [1, false, false, 6]);
    const good = (await s.answer(ann, first, 4)).body.result;
    assert.deepEqual([good.tries, good.done, good.right, good.score], [2, true, true, 6]);
    assert.equal((await s.answer(ann, first, 4)).status, 409);
    const { body: again } = await s.video({ action: 'again' });
    assert.deepEqual([again.command.do, again.command.from, again.command.until, again.question_id], ['again', 0, 20, first.id]);
    assert.equal((await s.video({ action: 'play' })).body.question_id, null);
    assert.equal((await s.video({ action: 'reached', question_id: first.id })).body.question_id, null);
    await s.video({ action: 'reached', question_id: second.id, at: 60 });
    assert.equal((await s.video({ action: 'again' })).body.command.from, 20);
    await s.video({ action: 'skip' });
    await call(teacher, 'POST', `${s.at}/end`, {});
    const report = await buildSessionReport(s.id);
    const one = report.questions.find(q => q.question_id === first.id);
    assert.deepEqual([one.skipped, one.responses[0].score], [[bob.id], 6]);
    assert.equal(report.questions.some(q => q.question_id === second.id), false);
  });

  await t.test('at their own pace: progress, watching again, and going past a question', async () => {
    const s = await begin('student_paced');
    const mine = body => call(ann, 'POST', `${s.at}/my-video`, { page_id: page.id, ...body });
    assert.equal((await s.video({ action: 'play' })).status, 409);
    const page1 = await s.view(ann);
    assert.ok(page1.video.src && page1.questions.length === 3);
    assert.deepEqual((await mine({ at: 20.14, again: first.id })).body.again, { [first.id]: 1 });
    assert.equal((await mine({ again: first.id })).status, 409);
    assert.deepEqual((await mine({ at: 61, passed: [second.id, 'nonsense'] })).body.passed, [second.id]);
    assert.equal((await s.view(ann)).video.progress.at, 61);
    let report = await buildSessionReport(s.id);
    assert.deepEqual(report.questions.map(q => [q.question_id, q.skipped]), [[second.id, [ann.id]]]);
    // They can go back and answer it
    const late = (await s.answer(ann, second, 3)).body;
    assert.deepEqual([late.result.done, late.result.right, late.result.score, late.right.text], [true, false, 0, '4']);
    report = await buildSessionReport(s.id);
    assert.deepEqual(report.questions[0].skipped, []);
  });

  await t.test('a copy uses the same file, and files without a lesson go', async () => {
    const copy = (await call(teacher, 'POST', `/lessons/${lesson.id}/duplicate`, {})).body;
    assert.deepEqual(copy.pages[0].questions.map(q => [q.at_seconds, q.tries, q.off_per_try]), [[20, 3, 4], [60, null, null], [null, 1, null]]);
    const [name] = fs.readdirSync(video.VIDEO_DIR);
    const before = new Date(Date.now() - 2 * 86_400_000);
    fs.utimesSync(path.join(video.VIDEO_DIR, name), before, before);
    await call(teacher, 'DELETE', `/pages/${page.id}/video`);
    assert.equal(await require('../src/services/lessonFiles').sweep(), 0);
    await call(teacher, 'DELETE', `/lessons/${copy.id}`);
    assert.equal(await require('../src/services/lessonFiles').sweep(), 1);
  });
});
