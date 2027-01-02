// Answering an alert about possible self-harm: the notice, the emails until
// someone starts, the history nobody can change, and the message to the student.
// Uses the migrated test database of CI.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

const KEYS = ['concern_check', 'concern_rules_off', 'concern_message_on', 'concern_message'];
const settled = () => new Promise(done => { setTimeout(done, 300); });
const minutes = (from, n) => new Date(new Date(from).getTime() + n * 60_000);

test('answering a possible sign of self-harm', { skip: !HAS_DB }, async (t) => {
  const mailer = require('../src/services/mailer');
  const { query } = require('../src/db');
  const concerns = require('../src/services/concerns');
  const notice = require('../src/services/concernNotice');
  const followUp = require('../src/services/concernFollowUp');
  const tag = `cr${Date.now().toString(36)}`;
  const mails = [];
  let down = false;
  mock.method(mailer, 'sendMail', async (mail) => {
    if (down) throw new Error('connect ECONNREFUSED');
    if (mail.to.includes(tag)) mails.push(mail);
    return { sent: true };
  });

  const app = express();
  app.use(express.json());
  app.use('/extension', require('../src/routes/extension'));
  app.use('/settings', require('../src/routes/concernDetection'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  // Two test files change these settings. They take turns.
  const turnOf = await require('../src/db').pool.connect();
  await turnOf.query(`SELECT pg_advisory_lock(hashtext('test:concern-settings'))`);
  const { rows: before } = await query('SELECT key, value FROM settings WHERE key = ANY($1)', [KEYS]);
  const set = (key, value) => query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, value]);
  await query('DELETE FROM settings WHERE key = ANY($1)', [KEYS]);
  mock.method(require('../src/services/safetyRecipients'), 'districtList', async () => [`district@${tag}.example`]);
  mock.method(require('../src/services/schoolTime'), 'getTimeZone', async () => 'America/Chicago');
  concerns.forget();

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
  const say = async (who, text) => (await call(who, 'POST', '/extension/concern', { source: 'typed', text, url: 'https://mail.example.org/' })).body;
  const shot = async (id) => (await query('SELECT * FROM screenshots WHERE id = $1', [id])).rows[0];
  const history = async (id) => (await call(boss, 'GET', `/extension/screenshots/${id}/history`)).body.history;

  const boss = await user('boss', 'superadmin');
  const teacher = await user('teacher', 'teacher');

  try {
    await t.test('detection needs the notice, in its current words', async () => {
      assert.equal((await call(teacher, 'GET', '/settings')).status, 403);
      assert.equal((await call(teacher, 'PUT', '/settings', { on: true })).status, 403);
      await query('DELETE FROM notice_acceptances');
      assert.equal((await call(boss, 'PUT', '/settings', { on: true })).status, 400);
      assert.equal((await call(boss, 'PUT', '/settings', { on: true, accept_version: 'older' })).status, 409);
      assert.equal(await concerns.isOn(), false);
      const { status, body } = await call(boss, 'PUT', '/settings', { on: true, accept_version: notice.VERSION });
      assert.equal(status, 200);
      assert.ok(body.on && body.notice.accepted.current && body.notice.accepted.email === `boss@${tag}.example`);
      assert.equal(body.history[0].changes.accepted, notice.VERSION);
      const { rows: [kept] } = await query('SELECT wording, name FROM notice_acceptances');
      assert.ok(kept.name === 'boss' && notice.PARAGRAPHS.every(p => kept.wording.includes(p)));
      // Other words: asked again, and it stays on meanwhile.
      await query(`UPDATE notice_acceptances SET version = 'older'`);
      const later = (await call(boss, 'GET', '/settings')).body;
      assert.ok(later.on && !later.notice.accepted.current);
      await call(boss, 'PUT', '/settings', { accept_version: notice.VERSION });
      assert.equal((await call(boss, 'GET', '/settings')).body.notice.accepted.current, true);
    });

    await t.test('a rule can be turned off, for Chrome too', async () => {
      const ann = await user('ann', 'student');
      const version = (await concerns.rules()).version;
      await call(boss, 'PUT', '/settings', { rule: { id: 'hopeless', on: false } });
      const now = await concerns.rules();
      assert.ok(now.version !== version && !now.rules.some(r => r.id === 'hopeless'));
      assert.equal((await say(ann, 'i hate my life')).id, null);
      assert.equal((await call(boss, 'PUT', '/settings', { rule: { id: 'nothing', on: false } })).status, 400);
      const back = (await call(boss, 'PUT', '/settings', { rule: { id: 'hopeless', on: true } })).body;
      assert.ok(back.rules.every(r => r.on));
      assert.ok((await say(ann, 'i hate my life')).id);
    });

    await t.test('the message to the student: only when on, once a day', async () => {
      const ben = await user('ben', 'student');
      assert.equal((await say(ben, 'i want to die')).message, undefined);
      assert.equal((await call(boss, 'PUT', '/settings', { message: ' ' })).status, 400);
      await call(boss, 'PUT', '/settings', { message_on: true, message: 'Talk to us.' });
      assert.equal((await say(ben, 'i feel suicidal')).message, 'Talk to us.');
      assert.equal((await say(ben, 'i want to kill myself')).message, undefined);
      assert.equal((await call(ben, 'POST', '/extension/concern', { source: 'search', text: 'teen suicide statistics', url: 'https://example.org/' })).body.message, undefined);
      await call(boss, 'PUT', '/settings', { message_on: false });
    });

    await t.test('emails until someone starts, and a history of it all', async () => {
      const cal = await user('cal', 'student');
      mails.length = 0;
      const { id } = await say(cal, 'i want to kill myself');
      await settled();
      assert.equal(mails.length, 1);
      assert.ok((await call(boss, 'GET', '/extension/urgent-waiting')).body.ids.includes(id));
      assert.equal((await call(teacher, 'GET', '/extension/urgent-waiting')).status, 403);

      // A Wednesday, 10:00 in Chicago.
      const start = new Date('2026-09-16T15:00:00Z');
      const nobody = () => mails.filter(m => m.subject.includes('Nobody has responded')).length;
      const at = async (when) => { await followUp.sendDue(when); return nobody(); };
      await query('UPDATE screenshots SET followup_at = NULL WHERE id <> $1', [id]);
      await query('UPDATE screenshots SET alerted_at = $2, followup_at = $3 WHERE id = $1', [id, start, minutes(start, 30)]);
      // The history can't be changed, so the time it came in is moved with the check off.
      await query('ALTER TABLE safety_alert_events DISABLE TRIGGER safety_alert_events_keep');
      await query(`UPDATE safety_alert_events SET created_at = $2 WHERE screenshot_id = $1 AND kind = 'urgent'`, [id, start]);
      await query('ALTER TABLE safety_alert_events ENABLE TRIGGER safety_alert_events_keep');

      assert.equal(await at(minutes(start, 29)), 0);
      assert.equal(await at(minutes(start, 30)), 1);
      assert.match(mails.at(-1).text, /came in 30 minutes ago/);
      assert.ok(!/kill/.test(mails.at(-1).text));
      assert.equal(await at(minutes(start, 59)), 1);
      assert.equal(await at(minutes(start, 60)), 2);
      assert.equal(await at(minutes(start, 119)), 2);
      // Away: tried again soon, and one line about it
      down = true;
      await at(minutes(start, 120));
      await at(minutes(start, 126));
      down = false;
      assert.equal(await at(minutes(start, 132)), 3);

      // Someone starts
      await call(boss, 'GET', `/extension/screenshots/${id}/matches`);
      await call(boss, 'GET', `/extension/screenshots/${id}/matches`);
      await call(boss, 'PATCH', `/extension/screenshots/${id}`, { status: 'in_review', assigned_to: 'self' });
      assert.equal(await at(minutes(start, 10_000)), 3);
      assert.ok(!(await call(boss, 'GET', '/extension/urgent-waiting')).body.ids.includes(id));
      await call(boss, 'PATCH', `/extension/screenshots/${id}`, { status: 'dismissed', resolution_notes: 'A song text' });
      await call(boss, 'PATCH', `/extension/screenshots/${id}`, { status: 'in_review' });

      const lines = await history(id);
      assert.deepEqual(lines.map(l => l.kind).sort(), ['decided', 'email', 'email', 'email', 'email', 'email', 'matched', 'opened', 'reopened', 'started', 'urgent']);
      const failed = lines.filter(l => l.kind === 'email' && !l.detail.accepted);
      assert.ok(failed.length === 1 && failed[0].detail.reason.includes('ECONNREFUSED'));
      const decided = lines.find(l => l.kind === 'decided');
      assert.ok(decided.who === 'boss' && decided.detail.notes === 'A song text' && decided.detail.decision === 'dismissed');
      assert.equal((await call(teacher, 'GET', `/extension/screenshots/${id}/history`)).status, 403);
      await assert.rejects(query('UPDATE safety_alert_events SET kind = $2 WHERE screenshot_id = $1', [id, 'x']), /can't be changed/);
      await assert.rejects(query('DELETE FROM safety_alert_events WHERE screenshot_id = $1', [id]), /can't be changed/);

      const rule = (await call(boss, 'GET', '/settings')).body.rules.find(r => r.id === 'kill-self');
      assert.ok(rule.alerts >= 1);
    });

    await t.test('hourly during school, and otherwise in the morning', async () => {
      const { rows } = await query('SELECT 1 FROM bell_schedule_periods');
      if (rows.length) return; // a school's own hours
      const next = async (iso) => (await followUp.nextAfter(new Date(iso))).toISOString();
      assert.equal(await next('2026-09-16T17:00:00Z'), '2026-09-16T18:00:00.000Z'); // Wednesday noon
      assert.equal(await next('2026-09-16T20:30:00Z'), '2026-09-17T12:30:00.000Z'); // 15:30, then 07:30
      assert.equal(await next('2026-09-17T12:30:00Z'), '2026-09-17T13:30:00.000Z');
      assert.equal(await next('2026-09-19T12:30:00Z'), '2026-09-20T12:30:00.000Z'); // a weekend
    });

    await t.test('what waits for review: one email each morning', async () => {
      await query(`UPDATE screenshots SET status = 'resolved' WHERE trigger = 'concern' AND student_id = ANY($1)`, [people]);
      const dee = await user('dee', 'student');
      const { id } = await say(dee, 'i hate my life');
      await settled();
      mails.length = 0;
      await followUp.remindReview();
      assert.equal(mails.length, 1);
      assert.ok(!/hate|dee\b/.test(mails[0].text));
      assert.ok((await history(id)).some(l => l.kind === 'email' && l.detail.stage === 'review'));
      await call(boss, 'PATCH', `/extension/screenshots/${id}`, { assigned_to: 'self' });
      mails.length = 0;
      await followUp.remindReview();
      assert.equal(mails.length, 0);

      // The history goes with its alert, and only then.
      await query('DELETE FROM screenshots WHERE id = $1', [id]);
      assert.equal(await shot(id), undefined);
      assert.equal((await query('SELECT 1 FROM safety_alert_events WHERE screenshot_id = $1', [id])).rowCount, 0);
    });
  } finally {
    await query('DELETE FROM screenshots WHERE student_id = ANY($1)', [people]);
    await query(`DELETE FROM notice_acceptances WHERE email LIKE $1`, [`%@${tag}.example`]);
    for (const id of people) await query('DELETE FROM users WHERE id = $1', [id]).catch(() => {});
    await query('DELETE FROM settings WHERE key = ANY($1)', [KEYS]);
    for (const { key, value } of before) await set(key, value);
    concerns.forget();
    turnOf.release(true);
    server.close();
  }
});
