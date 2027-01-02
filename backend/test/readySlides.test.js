/* global FormData, Blob */
// Ready-made slides, one question without a lesson, older sessions, and a website or
// a sound on a slide.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const fs = require('fs');
process.env.SCREENSHOT_DIR = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'ready-'));

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { OWN, PARTS, SUBJECTS, pictureFile } = require('../src/services/readySlides');
const { KINDS, cleanSettings } = require('../src/services/classpulseAnswers');

test('our own slides are complete, and none of them has points', () => {
  assert.equal(new Set(OWN.map(s => s.id)).size, OWN.length);
  for (const s of OWN) {
    const [q] = s.page.questions;
    assert.ok(PARTS.includes(s.part) && s.subjects.every(x => SUBJECTS.includes(x)) && s.page.title, s.id);
    assert.ok(Object.hasOwn(KINDS, q.question_type) && q.prompt, s.id);
    assert.equal(q.points, undefined, s.id);
    assert.deepEqual(cleanSettings(q.question_type, q.settings), { ...cleanSettings(q.question_type, {}), ...q.settings }, s.id);
    assert.equal(q.question_type === 'poll', q.options.length > 1, s.id);
    if (s.picture) assert.ok(fs.existsSync(pictureFile(s.picture)), s.id);
    if (q.question_type === 'drag') assert.ok(s.picture, s.id);
  }
});

test('ready-made slides and the rest', { skip: !HAS_DB && 'needs a database' }, async (t) => {
  const { query } = require('../src/db');
  const { used } = require('../src/services/lessonFiles');
  const { SOUND_DIR } = require('../src/services/lessonSounds');
  const { blockedSites } = require('../src/services/classpulseClass');
  const app = express();
  app.use(express.json());
  app.use('/p', require('../src/routes/classpulse'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  t.after(() => server.close());
  const person = async (name, role) => {
    const { rows: [u] } = await query('INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id', [`${name}-${Date.now()}@r.example`, name, role]);
    return { id: u.id, token: jwt.sign({ userId: u.id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const [ann, bob, boss, kid] = await Promise.all([['Ann', 'teacher'], ['Bob', 'teacher'], ['Boss', 'admin'], ['Kid', 'student']].map(p => person(...p)));
  const call = async (who, method, at, body) => {
    const form = body instanceof FormData;
    const res = await fetch(`http://127.0.0.1:${server.address().port}/p${at}`, { method, body: form ? body : body && JSON.stringify(body), headers: { ...(!form && { 'Content-Type': 'application/json' }), Authorization: `Bearer ${who.token}` } });
    const json = res.headers.get('content-type')?.includes('json');
    return { status: res.status, type: res.headers.get('content-type'), body: json ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
  t.after(async () => {
    const ids = [ann, bob, boss, kid].map(p => p.id);
    await query('DELETE FROM classpulse_ready_slides WHERE created_by = ANY($1)', [ids]);
    await query('DELETE FROM classpulse_sessions WHERE teacher_id = ANY($1)', [ids]);
    await query('DELETE FROM classpulse_lessons WHERE teacher_id = ANY($1)', [ids]);
    await query('DELETE FROM users WHERE id = ANY($1)', [ids]);
  });
  const lesson = (await call(ann, 'POST', '/lessons', { title: 'Rocks' })).body;
  let page;

  await t.test('several at once, in the order they were chosen', async () => {
    const before = (await call(ann, 'GET', '/ready-slides')).body;
    assert.ok(before.length >= 30 && before.every(s => !('picture' in s) && !('page' in s)));
    const { status, body } = await call(ann, 'POST', `/lessons/${lesson.id}/ready-slides`, { ids: ['odd-one-out', 'exit-ticket', 'nothing', 'topic-feeling'] });
    assert.equal(status, 201);
    assert.deepEqual(body.pages.map(p => [p.position, p.questions[0].question_type, p.questions[0].points, !!p.image_url]), [[1, 'poll', null, true], [2, 'exit_ticket', null, false], [3, 'drag', null, true]]);
    assert.deepEqual(body.pages[0].questions[0].options.map(o => o.text), ['A', 'B', 'C', 'D']);
    [page] = body.pages;
    assert.equal((await call(ann, 'GET', '/ready-slides/odd-one-out/image')).type, 'image/png');
    assert.equal((await call(ann, 'GET', `/slide-image/${page.id}`)).type, 'image/png');
    assert.equal((await call(ann, 'POST', `/lessons/${lesson.id}/ready-slides`, { ids: ['nothing'] })).status, 400);
    assert.equal((await call(bob, 'POST', `/lessons/${lesson.id}/ready-slides`, { ids: ['exit-ticket'] })).status, 403);
    assert.equal((await call(kid, 'GET', '/ready-slides')).status, 403);
  });

  await t.test('a slide saved for all staff', async () => {
    assert.equal((await call(ann, 'POST', `/pages/${page.id}/ready-slide`, { part: 'middle' })).status, 400);
    assert.equal((await call(bob, 'POST', `/pages/${page.id}/ready-slide`, { part: 'end' })).status, 403);
    assert.equal((await call(ann, 'POST', `/pages/${page.id}/ready-slide`, { part: 'end', subjects: ['math', 'x'] })).status, 204);
    const mine = (await call(bob, 'GET', '/ready-slides')).body.find(s => s.shared_by === 'Ann');
    assert.deepEqual([mine.part, mine.subjects, mine.mine, mine.has_picture], ['end', ['math'], false, true]);
    const own = (await call(bob, 'POST', '/lessons', { title: 'Mine' })).body;
    const [copy] = (await call(bob, 'POST', `/lessons/${own.id}/ready-slides`, { ids: [mine.id] })).body.pages;
    assert.equal(copy.questions[0].options.length, 4);
    assert.equal((await call(bob, 'GET', `/slide-image/${copy.id}`)).status, 200);
    assert.ok((await used()).some(f => f.startsWith('classpulse-slides/ready/'))); // on every server, and in backups
    assert.equal((await call(bob, 'DELETE', `/ready-slides/${mine.id}`)).status, 404);
    assert.equal((await call(boss, 'DELETE', `/ready-slides/${mine.id}`)).status, 204);
    assert.equal((await call(bob, 'GET', `/slide-image/${copy.id}`)).status, 200); // a copy stays
  });

  await t.test('a website and a sound', async () => {
    for (const url of ['javascript:alert(1)', 'nothing', 'ftp://example.org']) assert.equal((await call(ann, 'PUT', `/pages/${page.id}/website`, { url })).status, 400, url);
    assert.deepEqual((await call(ann, 'PUT', `/pages/${page.id}/website`, { url: 'www.example.org/rain', label: ' Rain ' })).body, { website: { url: 'https://www.example.org/rain', label: 'Rain' } });
    await blockedSites(lesson.id, ann.id); // reads it too
    const upload = (bytes, name) => { const f = new FormData(); f.append('file', new Blob([bytes]), name); return call(ann, 'POST', `/pages/${page.id}/audio`, f); };
    assert.equal((await upload('hello', 'a.mp3')).status, 400);
    assert.equal((await upload(Buffer.alloc(20 * 1024 * 1024 + 1), 'long.mp3')).status >= 400, true);
    await new Promise(r => setTimeout(r, 100));
    assert.deepEqual(fs.readdirSync(SOUND_DIR).filter(f => f.startsWith('upload-')), [], 'nothing stays behind');
    const { status, body } = await upload('ID3 pretend sound', 'The word.mp3');
    assert.deepEqual([status, body.audio.title], [201, 'The word']);
    const s = (await call(ann, 'POST', '/sessions/start', { lesson_id: lesson.id })).body;
    await call(kid, 'POST', `/join/${s.join_code}`, {});
    const seen = (await call(kid, 'GET', `/join/${s.join_code}`)).body.currentPage;
    assert.deepEqual([seen.website.label, seen.audio], ['Rain', body.audio]);
    const sound = await call(kid, 'GET', `/slide-audio/${page.id}`);
    assert.deepEqual([sound.type, sound.body.toString()], ['audio/mpeg', 'ID3 pretend sound']);
    assert.ok((await used()).some(f => f.startsWith('classpulse-audio/')));
    const copy = (await call(ann, 'POST', `/lessons/${lesson.id}/duplicate`, {})).body;
    assert.deepEqual([copy.pages[0].website.label, copy.pages[0].audio.title], ['Rain', 'The word']);
    await call(ann, 'POST', `/sessions/${s.id}/end`, {});
  });

  await t.test('ask one question, and find it again', async () => {
    assert.equal((await call(ann, 'POST', '/quick-question', { question_type: 'poll', prompt: 'Ready?', options: [{ text: 'Yes' }] })).status, 400);
    const { body: q } = await call(ann, 'POST', '/quick-question', { question_type: 'poll', prompt: 'Ready 100%?', options: [{ text: 'Yes' }, { text: 'No' }] });
    assert.equal((await call(ann, 'GET', '/lessons')).body.some(l => l.id === q.id), false);
    const s = (await call(ann, 'POST', '/sessions/start', { lesson_id: q.id })).body;
    const list = async rest => (await call(ann, 'GET', `/sessions?${rest}`)).body.map(x => x.lesson_title);
    assert.deepEqual(await list(`search=${encodeURIComponent('100%')}`), ['Ready 100%?']);
    assert.equal((await call(ann, 'PUT', `/sessions/${s.id}/archive`, {})).status, 404); // still going on
    await call(ann, 'POST', `/sessions/${s.id}/end`, {});
    assert.equal((await call(bob, 'PUT', `/sessions/${s.id}/archive`, {})).status, 404);
    assert.equal((await call(ann, 'PUT', `/sessions/${s.id}/archive`, {})).status, 204);
    assert.deepEqual([await list(''), await list('archived=true')], [['Rocks'], ['Ready 100%?']]);
    await call(ann, 'PUT', `/sessions/${s.id}/archive`, { archived: false });
    assert.deepEqual(await list('archived=true'), []);
  });
});
