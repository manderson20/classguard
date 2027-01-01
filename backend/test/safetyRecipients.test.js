// A safety alert reaches the student's own school first, and the district list
// when nobody starts on it. Uses the migrated test database and Redis of CI.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

test('the school hears first, the district list later or when something is wrong', { skip: !HAS_DB }, async () => {
  const mailer = require('../src/services/mailer');
  const tag = `safe${Date.now().toString(36)}`;
  let mails = [];
  let broken = () => false;
  mock.method(mailer, 'sendMail', async (mail) => {
    if (!mail.to.includes(tag)) return { sent: true };
    if (broken(mail)) throw new Error('mail server is down');
    mails.push(mail);
    return { sent: true };
  });
  const { query } = require('../src/db');
  const recipients = require('../src/services/safetyRecipients');
  const KEYS = ['safety_alert_delay_minutes'];
  const { rows: before } = await query('SELECT key, value FROM settings WHERE key = ANY($1)', [KEYS]);
  await query('DELETE FROM settings WHERE key = ANY($1)', [KEYS]);
  const app = express();
  app.use(express.json());
  app.use('/', require('../src/routes/safetyRecipients'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));

  const one = async (sql, args) => (await query(sql, args)).rows[0].id;
  const user = async (name, role) => {
    const id = await one('INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, $3, $4) RETURNING id', [`${tag}-${name}`, mail(name), name, role]);
    return { id, token: jwt.sign({ userId: id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const mail = name => `${name}-${tag}@s.example`;
  const call = async (who, method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}` },
    });
    return { status: res.status, body: await res.json() };
  };
  const school = name => one('INSERT INTO schools (name) VALUES ($1) RETURNING id', [`${name} ${tag}`]);
  const picture = student => one(
    `INSERT INTO screenshots (student_id, url, trigger, file_path, file_size) VALUES ($1, 'https://example.org/', 'manual', 'none', 1) RETURNING id`, [student.id]);
  const district = [mail('district'), mail('Principal')]; // the principal is on both lists
  const alert = async (student, refId, kind = 'safety') => {
    mails = [];
    await recipients.deliver({ kind, studentId: student.id, refId, district, mail: { subject: 'Alert', text: 'The alert.' } });
    return mails.map(m => m.to.split(',').sort());
  };
  const due = async refId => { mails = []; await query('UPDATE safety_alerts_waiting SET due_at = NOW() WHERE ref_id = $1', [refId]); await recipients.sendWaiting(); return mails; };
  const waiting = async refId => (await query('SELECT 1 FROM safety_alerts_waiting WHERE ref_id = $1', [refId])).rowCount;
  const pictures = [];
  const newPicture = async student => { const id = await picture(student); pictures.push(id); return id; };

  const schools = [await school('High'), await school('Middle')];
  const [student, both, nowhere, admin, principal, teacher] = await Promise.all([
    user('student', 'student'), user('both', 'student'), user('nowhere', 'student'), user('admin', 'superadmin'), user('principal', 'staff'), user('teacher', 'teacher')]);
  try {
    await query(`INSERT INTO user_schools (user_id, school_id, source) VALUES ($1, $3, 'manual'), ($2, $3, 'manual'), ($2, $4, 'manual')`, [student.id, both.id, ...schools]);
    const person = (name, more) => ({ email: mail(name), safety: true, ai_chats: false, filter_bypass: false, ...more });
    const put = (who, id, people) => call(who, 'PUT', `/schools/${id}`, { people });

    // Nobody chosen for the school: as before
    assert.deepEqual(await alert(student, await newPicture(student)), [[...district].sort()]);

    // Who may change it, and what is refused
    for (const who of [teacher, principal, student]) {
      assert.equal((await call(who, 'GET', '/')).status, 403);
      assert.equal((await put(who, schools[0], [])).status, 403);
    }
    for (const people of [null, [person('a', { email: 'nope' })], [person('a'), person('A')], [person('a', { safety: false })]]) {
      assert.equal((await put(admin, schools[0], people)).status, 400);
    }
    assert.equal((await put(admin, 'none', [person('a')])).status, 404);
    assert.equal((await call(admin, 'PUT', '/delay', { minutes: 7 })).status, 400);
    assert.equal((await put(admin, schools[0], [person('principal'), person('old')])).status, 200);
    const saved = await put(admin, schools[0], [person('principal', { ai_chats: true }), person('counselor')]);
    const mine = saved.body.schools.find(s => s.id === schools[0]);
    assert.deepEqual(mine.people.map(p => [p.email, p.name, p.cannot_open]),
      [[mail('counselor'), null, ['safety']], [mail('principal'), 'principal', ['safety', 'ai_chats']]]);
    await put(admin, schools[1], [person('middle')]);

    // The school first. The district list when nobody started on it, once, without whoever already knew.
    const first = await newPicture(student);
    assert.deepEqual(await alert(student, first), [[mail('counselor'), mail('principal')]]);
    mails = [];
    await recipients.sendWaiting();
    assert.equal(mails.length, 0, 'not before the wait is over');
    const late = await due(first);
    assert.deepEqual(late.map(m => m.to), [mail('district')]);
    assert.match(late[0].text, /nobody has started on it 15 minutes after High .*The alert\./s);
    assert.equal((await due(first)).length, 0);

    // Someone started on it, or the picture is gone
    for (const change of [`UPDATE screenshots SET status = 'in_review' WHERE id = $1`, `UPDATE screenshots SET assigned_to = student_id WHERE id = $1`, 'DELETE FROM screenshots WHERE id = $1']) {
      const id = await newPicture(student);
      await alert(student, id);
      await query(change, [id]);
      assert.equal((await due(id)).length, 0, change);
      assert.equal(await waiting(id), 0);
    }

    // Two schools, no school, and a kind of alert nobody there gets
    assert.deepEqual(await alert(both, await newPicture(both)), [[mail('counselor'), mail('middle'), mail('principal')]]);
    assert.deepEqual(await alert(nowhere, await newPicture(nowhere)), [[...district].sort()]);
    assert.deepEqual(await alert(student, await newPicture(student), 'filter_bypass'), [[...district].sort()]);
    assert.deepEqual(await alert(student, await newPicture(student), 'ai_chats'), [[mail('principal')]]);

    // The school's email fails: the district list hears now, and it's tried again when that fails too
    broken = m => m.to.includes(mail('counselor'));
    const failed = await alert(student, await newPicture(student));
    assert.deepEqual(failed, [[mail('district')]]);
    assert.match(mails[0].text, /couldn't be sent/);
    broken = () => true;
    const down = await newPicture(student);
    assert.deepEqual(await alert(student, down), []);
    assert.equal(await waiting(down), 1);
    broken = () => false;
    assert.equal((await due(down)).length, 1);
    assert.equal(await waiting(down), 0);

    // Everyone at the same time
    assert.equal((await call(admin, 'PUT', '/delay', { minutes: 0 })).body.delay_minutes, 0);
    const together = await newPicture(student);
    assert.deepEqual(await alert(student, together), [[mail('counselor'), mail('district'), mail('principal')]]);
    assert.equal(await waiting(together), 0);

    mails = [];
    assert.deepEqual((await call(admin, 'POST', `/schools/${schools[1]}/test`)).body.sentTo, [mail('middle')]);
    assert.equal(mails.length, 1);
  } finally {
    server.close();
    mock.restoreAll();
    await query('DELETE FROM safety_alerts_waiting WHERE ref_id = ANY($1)', [pictures]);
    await query('DELETE FROM settings WHERE key = ANY($1)', [KEYS]);
    for (const row of before) await query('INSERT INTO settings (key, value) VALUES ($1, $2)', [row.key, row.value]);
    await query('DELETE FROM schools WHERE id = ANY($1)', [schools]);
    await query('DELETE FROM users WHERE google_id LIKE $1', [`${tag}-%`]);
  }
});
