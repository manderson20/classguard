// What a student types or searches for becomes an alert with a level, and a
// flagged page alerts staff even without its picture. Uses the migrated test
// database and Redis of CI.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
process.env.SCREENSHOT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'concerns-'));

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

const PICTURE = `data:image/png;base64,${Buffer.from('89504e470d0a1a0a00', 'hex').toString('base64')}`;
const settled = () => new Promise(done => { setTimeout(done, 300); });

test('safety alerts for what students type, search for and open', { skip: !HAS_DB }, async (t) => {
  const mailer = require('../src/services/mailer');
  const mails = [];
  const { query } = require('../src/db');
  const concerns = require('../src/services/concerns');
  const events = require('../src/events');
  const tag = `cc${Date.now().toString(36)}`;
  mock.method(mailer, 'sendMail', async (mail) => { mails.push(mail); return { sent: true }; });
  const banners = [];
  events.on('safety:urgent_alert', p => banners.push(p));

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/', require('../src/routes/extension'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  // Two test files change these settings. They take turns.
  const turnOf = await require('../src/db').pool.connect();
  await turnOf.query(`SELECT pg_advisory_lock(hashtext('test:concern-settings'))`);
  const { rows: before } = await query(`SELECT key, value FROM settings WHERE key = 'concern_check'`);
  const set = (key, value) => query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, value]);
  const turn = async (on) => { await set('concern_check', String(on)); concerns.forget(); };
  mock.method(require('../src/services/safetyRecipients'), 'districtList', async () => [`district@${tag}.example`]);

  const people = [];
  const user = async (name, role) => {
    const { rows: [{ id }] } = await query('INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, $3, $4) RETURNING id',
      [`${tag}-${name}`, `${name}@${tag}.example`, name, role]);
    people.push(id);
    return { id, token: jwt.sign({ userId: id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const call = async (who, method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}` },
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const say = (who, text, source = 'typed', url = 'https://mail.example.org/') => call(who, 'POST', '/concern', { source, text, url, title: 'Page' });
  const alerts = async (who) => (await query('SELECT * FROM screenshots WHERE student_id = $1 ORDER BY created_at', [who.id])).rows;
  const shot = (who, body) => call(who, 'POST', '/screenshot', { url: 'https://example.org/a', title: 'A', trigger: 'content_violation', trigger_detail: 'keyword:want to die (self_harm)', ...body });

  const boss = await user('boss', 'superadmin');
  const teacher = await user('teacher', 'teacher');
  const staff = await user('staff', 'admin');

  try {
    await t.test('off: today\'s alerts work, also without a picture', async () => {
      await turn(false);
      const ann = await user('ann', 'student');
      assert.deepEqual((await call(ann, 'GET', '/concern-rules')).body, { version: null, rules: [] });
      assert.equal((await call(ann, 'POST', '/heartbeat', {})).body.concern_rules, null);
      assert.equal((await say(ann, 'i want to kill myself')).body.id, null);
      assert.equal((await alerts(ann)).length, 0);

      const res = await shot(ann, { data_url: null });
      assert.equal(res.status, 200);
      await settled();
      const [alert] = await alerts(ann);
      assert.ok(alert.alerted_at && alert.file_path === null && alert.risk_score >= 85);
      assert.equal(mails.filter(m => m.text.includes(alert.id)).length, 1);
      assert.equal(banners.filter(b => b.screenshotId === alert.id).length, 1);
      assert.equal((await call(boss, 'GET', `/screenshots/${alert.id}/image`)).status, 404);

      // A picture that can't be written doesn't cost the alert either.
      const bea = await user('bea', 'student');
      const fail = mock.method(fs.promises, 'writeFile', async () => { throw new Error('ENOSPC'); });
      assert.equal((await shot(bea, { data_url: PICTURE })).status, 200);
      fail.mock.restore();
      assert.equal((await alerts(bea))[0].file_path, null);
      // Only for flagged pages
      assert.equal((await shot(bea, { data_url: null, trigger: 'manual' })).status, 400);
      assert.equal((await shot(bea, { data_url: null, trigger: 'risky_category', trigger_detail: 'uncategorized' })).body.kept, false);
      assert.equal((await shot(bea, { data_url: PICTURE, trigger: 'concern' })).status, 400);
    });

    await turn(true);

    await t.test('levels, joining and the picture', async () => {
      const cal = await user('cal', 'student');
      assert.equal((await call(cal, 'POST', '/heartbeat', {})).body.concern_rules, (await concerns.rules()).version);
      assert.equal((await call(staff, 'POST', '/heartbeat', {})).body.concern_rules, null);
      assert.equal((await say(staff, 'i want to kill myself')).body.id, null, 'students only');
      mails.length = 0;

      assert.equal((await say(cal, 'the mitochondria is the powerhouse of the cell')).body.id, null);
      assert.equal((await say(cal, 'x', 'elsewhere')).status, 400);
      const first = (await say(cal, 'i hate my life')).body;
      assert.ok(first.id && first.picture && !('level' in first));
      await settled();
      assert.equal(mails.length, 0, 'a review waits');
      assert.equal((await alerts(cal))[0].risk_score, 70);

      // The picture goes to that alert, once, and only from the same student.
      const dan = await user('dan', 'student');
      assert.equal((await shot(dan, { data_url: PICTURE, trigger: 'concern', alert_id: first.id })).body.id, null);
      assert.equal((await shot(cal, { data_url: PICTURE, trigger: 'concern', alert_id: first.id })).body.id, first.id);
      assert.equal((await shot(cal, { data_url: PICTURE, trigger: 'concern', alert_id: first.id })).body.id, null);

      // Urgent joins it and raises it. One email, without the words.
      assert.deepEqual((await say(cal, 'i want to kill myself, really')).body, { id: first.id, picture: false });
      await say(cal, 'i want to die', 'search', 'https://www.google.com/search?q=i+want+to+die');
      await settled();
      const [alert, ...more] = await alerts(cal);
      assert.equal(more.length, 0);
      assert.equal(alert.risk_score, 95);
      const sent = mails.filter(m => m.to.includes(tag));
      assert.equal(sent.length, 1);
      assert.ok(sent[0].text.includes(alert.id) && !/kill|die\b/.test(sent[0].text + sent[0].subject));

      // The same words again are only counted.
      await say(cal, 'I want to kill myself, really');
      assert.equal((await query('SELECT 1 FROM safety_matches WHERE screenshot_id = $1', [alert.id])).rowCount, 3);
      // Encrypted in the database
      assert.ok((await query('SELECT excerpt FROM safety_matches WHERE screenshot_id = $1', [alert.id])).rows.every(m => m.excerpt.startsWith('v1:')));

      // Dealt with: the next one is a new alert.
      await call(boss, 'PATCH', `/screenshots/${alert.id}`, { status: 'resolved' });
      const next = (await say(cal, 'i want to kill myself')).body;
      assert.notEqual(next.id, alert.id);
      await settled();
      assert.equal(mails.filter(m => m.to.includes(tag)).length, 2);
    });

    await t.test('several signs in a day are urgent', async () => {
      const eve = await user('eve', 'student');
      for (const text of ['i hate my life', 'nobody would miss me']) await say(eve, text);
      assert.equal((await alerts(eve))[0].risk_score, 70);
      await say(eve, 'suicide hotline', 'search');
      const [alert] = await alerts(eve);
      assert.ok(alert.risk_score === 95 && alert.alerted_at);
      await settled();
    });

    await t.test('the subject alone is background, and reading it back is recorded', async () => {
      const fay = await user('fay', 'student');
      mails.length = 0;
      assert.equal((await say(fay, 'teen suicide statistics', 'search')).body.picture, false);
      await say(fay, 'causes of suicide', 'search');
      // Words on a page, from an extension that still sends a picture of them
      assert.equal((await shot(fay, { data_url: PICTURE })).body.kept, false);
      assert.equal((await say(fay, 'not a keyword of this school', 'page')).body.id, null);
      await settled();
      const [only, ...rest] = await alerts(fay);
      assert.equal(rest.length, 0);
      assert.equal(only.status, 'background');
      assert.equal(mails.length, 0);

      const list = async (who, q = '') => (await call(who, 'GET', `/screenshots?student_id=${fay.id}${q}`)).body;
      assert.deepEqual(await list(boss), []);
      assert.equal((await list(boss, '&status=background')).length, 1);

      const { id } = (await say(fay, 'i feel suicidal')).body;
      const [row] = await list(boss);
      assert.ok(row.id === id && row.has_picture === false && !('file_path' in row) && !JSON.stringify(row).includes('i feel'));
      const { matches } = (await call(boss, 'GET', `/screenshots/${id}/matches`)).body;
      assert.deepEqual(matches.map(m => [m.text, m.other]).slice(0, 1), [['i feel suicidal', false]]);
      assert.equal(matches.filter(m => m.other).length, 3);
      assert.equal((await query(`SELECT 1 FROM device_view_audit WHERE student_id = $1 AND action = 'concern_viewed'`, [fay.id])).rowCount, 1);

      // Not for a teacher who has the student in class
      const { rows: [c] } = await query('INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [tag, teacher.id]);
      await query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [c.id, fay.id]);
      assert.deepEqual(await list(teacher), []);
      assert.equal((await call(teacher, 'GET', `/screenshots/${id}/matches`)).status, 403);
      assert.equal((await call(teacher, 'GET', `/screenshots/${id}/image`)).status, 404);
      assert.equal((await call(teacher, 'PATCH', `/screenshots/${id}`, { status: 'dismissed' })).status, 403);
      await query('DELETE FROM classes WHERE id = $1', [c.id]);
      // Nor in a parent report by itself
      const { rowCount } = await query(`SELECT 1 FROM screenshots WHERE student_id = $1 AND trigger = 'concern'`, [fay.id]);
      assert.equal(rowCount, 2);
    });
  } finally {
    await query('DELETE FROM screenshots WHERE student_id = ANY($1)', [people]);
    await query('UPDATE devices SET current_user_id = NULL WHERE current_user_id = ANY($1)', [people]);
    // Someone in the audit record can't be deleted.
    for (const id of people) await query('DELETE FROM users WHERE id = $1', [id]).catch(() => {});
    await query(`DELETE FROM settings WHERE key = 'concern_check'`);
    for (const { key, value } of before) await set(key, value);
    concerns.forget();
    turnOf.release(true);
    server.close();
    fs.rmSync(process.env.SCREENSHOT_DIR, { recursive: true, force: true });
  }
});
