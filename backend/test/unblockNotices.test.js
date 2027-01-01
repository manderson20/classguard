// Staff hear about new unblock requests, and whoever asked gets the answer.
// Uses the migrated test database and Redis that CI provides.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

test('a request reaches staff, and the answer reaches whoever asked', { skip: !HAS_DB }, async () => {
  const mails = [];
  let mailWorks = true;
  const mailer = require('../src/services/mailer');
  mock.method(mailer, 'sendMail', async (mail) => { if (!mailWorks) throw new Error('mail server is down'); mails.push(mail); return { sent: true }; });
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const events = require('../src/events');
  const notices = require('../src/services/unblockNotices');
  const noWait = async () => { for (const key of await redis.keys('classguard:unblock-notices:wait:*')) await redis.del(key); };
  const SETTINGS = ['unblock_request_emails', 'unblock_request_email_error', 'unblock_requests_who'];
  const { rows: before } = await query('SELECT key, value FROM settings WHERE key = ANY($1)', [SETTINGS]);
  const tag = `tell${Date.now().toString(36)}`;
  const app = express();
  app.use(express.json());
  app.use('/unblock-requests', require('../src/routes/unblockRequests'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));

  const ids = [];
  const user = async (name, role) => {
    const { rows: [u] } = await query(
      `INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, $3, $4) RETURNING id, email`, [`${tag}-${name}`, `${name}-${tag}@s.example`, `${name} ${tag}`, role]);
    ids.push(u.id);
    return { ...u, token: jwt.sign({ userId: u.id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const call = async (who, method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/unblock-requests${path}`, {
      method, body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(who && { Authorization: `Bearer ${who.token}` }) },
    });
    return { status: res.status, body: await res.json() };
  };
  const next = name => new Promise(done => events.once(name, done));
  const until = async (ready) => { for (let i = 0; i < 50 && !ready(); i++) await new Promise(r => setTimeout(r, 20)); assert.ok(ready()); };
  // Which of this test's requests are in the next email. Other tests make some too.
  const emailed = async () => {
    await noWait();
    const count = mails.length;
    await notices.emailNew();
    return [...(mails[count]?.text || '').matchAll(new RegExp(`^(\\w+)-${tag}\\.example`, 'gm'))].map(m => m[1]);
  };
  const site = n => `${n}-${tag}.example`;

  try {
    const student = await user('student', 'student');
    const other   = await user('other', 'student');
    const teacher = await user('teacher', 'teacher');
    const admin   = await user('admin', 'admin');
    await query(`DELETE FROM settings WHERE key = 'unblock_requests_who'`);

    // Only people who may answer choose who is emailed
    assert.equal((await call(teacher, 'GET', '/notices')).status, 403);
    assert.equal((await call(student, 'PUT', '/notices', { emails: [] })).status, 403);
    assert.equal((await call(admin, 'PUT', '/notices', { emails: ['nope'] })).status, 400);
    await call(admin, 'PUT', '/notices', { emails: [] });
    await call(student, 'POST', '', { domain: site('early') });
    const { emails, error } = (await call(admin, 'PUT', '/notices', { emails: ['it@s.example'] })).body;
    assert.deepEqual({ emails, error }, { emails: ['it@s.example'], error: null });
    assert.deepEqual(await emailed(), [], 'requests from before it was turned on stay quiet');

    // Staff hear right away, and get one email for several requests
    const heard = next('unblock:requested');
    const first = (await call(student, 'POST', '', { domain: site('maps'), reason: 'Homework' })).body.id;
    assert.deepEqual(await heard, { id: first, domain: site('maps'), kind: 'site', name: `student ${tag}`, className: null });
    mailWorks = false;
    assert.deepEqual(await emailed(), []);
    assert.match((await call(admin, 'GET', '/notices')).body.error, /mail server is down/);
    mailWorks = true;
    assert.equal((await notices.emailNew()).sent, false, 'waits before trying again');
    assert.deepEqual(await emailed(), ['maps']);
    assert.equal(mails.at(-1).to, 'it@s.example');
    assert.match(mails.at(-1).text, new RegExp(`${site('maps')}[^]*student ${tag}[^]*Homework`));
    assert.equal((await call(admin, 'GET', '/notices')).body.error, null);

    const second = (await call(student, 'POST', '', { domain: site('second') })).body.id;
    const gone   = (await call(other, 'POST', '', { domain: site('gone') })).body.id;
    await call(other, 'POST', '', { domain: site('third') });
    assert.equal((await notices.emailNew()).sent, false, 'collected after an email');
    // Told a moment after the reply, so wait, or the next answer is mistaken for this one.
    const denied = next('unblock:answered');
    await call(admin, 'PATCH', `/${gone}`, { status: 'denied' });
    assert.equal((await denied).userId, other.id);
    assert.deepEqual(await emailed(), ['second', 'third'], 'answered ones are left out');

    // The student's answer: open for them, with the message and never the note
    const told = next('unblock:answered');
    await call(admin, 'PATCH', `/${first}`, { status: 'approved', target: 'student', target_id: student.id, duration: 'forever', reason: 'staff only', message: ' Good luck! ' });
    assert.deepEqual((({ userId, status, message }) => ({ userId, status, message }))(await told), { userId: student.id, status: 'approved', message: 'Good luck!' });
    // Approved, but for somebody else
    await call(admin, 'PATCH', `/${second}`, { status: 'approved', target: 'student', target_id: other.id, duration: '1h' });
    const answers = await notices.answersFor(student.id);
    assert.deepEqual(answers.map(({ text, open, message }) => ({ text, open, message })), [
      { text: `${site('maps')} is open for you.`, open: true, message: 'Good luck!' },
      { text: `Your request to open ${site('second')} was approved.`, open: false, message: null },
    ]);
    assert.doesNotMatch(JSON.stringify(answers), /staff only/);
    assert.equal((await call(admin, 'PATCH', `/${gone}`, { status: 'denied' })).status, 409, 'answered once');

    // Seen once, and only by whoever asked
    await call(other, 'POST', '/answers/seen', { ids: [first] });
    assert.equal((await notices.answersFor(student.id)).length, 2);
    await call(student, 'POST', '/answers/seen', { ids: [first] });
    assert.deepEqual((await notices.answersFor(student.id)).map(a => a.id), [second]);
    await call(student, 'POST', '/answers/seen', {});

    // Staff by email. A typed address only when it belongs to an account.
    mails.length = 0;
    const mine = (await call(teacher, 'POST', '', { domain: site('mine') })).body.id;
    await call(admin, 'PATCH', `/${mine}`, { status: 'denied', message: 'Use the other one', review_note: 'staff only' });
    await until(() => mails.length === 1);
    assert.equal(mails[0].to, teacher.email);
    assert.match(mails[0].text, /wasn't approved[^]*Use the other one/);
    assert.doesNotMatch(mails[0].text, /staff only/);
    for (const requester_email of [`stranger-${tag}@elsewhere.example`, other.email]) {
      const { id } = (await call(null, 'POST', '', { domain: site('typed'), requester_email })).body;
      const done = next('unblock:answered');
      await call(admin, 'PATCH', `/${id}`, { status: 'denied' });
      await done;
    }
    await until(() => mails.length === 2);
    assert.equal(mails[1].to, other.email);
  } finally {
    await query('DELETE FROM site_access WHERE created_by = ANY($1)', [ids]);
    await query('DELETE FROM unblock_requests WHERE domain LIKE $1', [`%${tag}%`]);
    await query('DELETE FROM users WHERE id = ANY($1)', [ids]);
    await query('DELETE FROM settings WHERE key = ANY($1)', [SETTINGS]);
    for (const { key, value } of before) await query('INSERT INTO settings (key, value) VALUES ($1, $2)', [key, value]);
    await noWait();
    server.close();
    mock.restoreAll();
  }
});

test('the people of a school get its requests, and the chosen list gets the rest', { skip: !HAS_DB }, async () => {
  const mails = [];
  mock.method(require('../src/services/mailer'), 'sendMail', async (mail) => { mails.push(mail); return { sent: true }; });
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const notices = require('../src/services/unblockNotices');
  const recipients = require('../src/services/safetyRecipients');
  const { emails: before } = await notices.getSettings();
  const tag = `school${Date.now().toString(36)}`;
  const insert = async (table, row) => (await query(
    `INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`)}) RETURNING *`, Object.values(row))).rows[0];
  const user = (name, role) => insert('users', { google_id: `${tag}-${name}`, email: `${name}-${tag}@s.example`, full_name: name, role });
  let round = 0;
  // { address: which of these requests it got }. Other tests make some too.
  const send = async (asks) => {
    round += 1;
    for (const key of await redis.keys('classguard:unblock-notices:wait:*')) await redis.del(key);
    mails.length = 0;
    for (const [name, row] of Object.entries(asks)) await insert('unblock_requests', { domain: `${name}-${round}-${tag}.example`, ...row });
    await notices.emailNew();
    const mine = mails.map(m => [m.to, [...m.text.matchAll(new RegExp(`^(\\w+)-${round}-${tag}`, 'gm'))].map(x => x[1]).sort().join(' ')]);
    return Object.fromEntries(mine.filter(([, names]) => names));
  };
  try {
    const [high, middle] = [await insert('schools', { name: `High ${tag}` }), await insert('schools', { name: `Middle ${tag}` })];
    const [h, m, nowhere, teacher] = [await user('h', 'student'), await user('m', 'student'), await user('n', 'student'), await user('t', 'teacher')];
    for (const [u, s] of [[h, high], [m, middle]]) await insert('user_schools', { user_id: u.id, school_id: s.id, source: 'manual' });
    const cls = await insert('classes', { name: tag, teacher_id: teacher.id, school_id: middle.id });
    const asks = {
      high: { student_id: h.id }, middle: { student_id: m.id }, nowhere: { student_id: nowhere.id }, typed: { requester_email: `x-${tag}@s.example` },
      wholeclass: { student_id: teacher.id, class_id: cls.id }, inclass: { student_id: teacher.id, class_id: cls.id, for_student_id: h.id },
    };
    const list = `list-${tag}@s.example`;
    await notices.setEmails([list]);
    await recipients.setPeople(middle.id, [{ email: 'other@s.example', safety: true }]);
    assert.deepEqual(await send(asks), { [list]: 'high inclass middle nowhere typed wholeclass' }, 'nobody is chosen for these: the list still gets everything');
    await recipients.setPeople(middle.id, [{ email: 'middle@s.example', unblock_requests: true }, { email: 'other@s.example', safety: true }]);
    assert.deepEqual(await send(asks), { [list]: 'high inclass nowhere typed', 'middle@s.example': 'middle wholeclass' });
    await recipients.setPeople(high.id, [{ email: 'high@s.example', unblock_requests: true }]);
    assert.deepEqual(await send(asks), { [list]: 'nowhere typed', 'middle@s.example': 'middle wholeclass', 'high@s.example': 'high inclass' });
  } finally {
    await query(`UPDATE unblock_requests SET status = 'denied', emailed_at = NOW() WHERE domain LIKE $1`, [`%${tag}%`]);
    await query('UPDATE schools SET is_active = false WHERE name LIKE $1', [`%${tag}`]);
    await query('UPDATE users SET is_active = false WHERE google_id LIKE $1', [`${tag}%`]);
    await notices.setEmails(before);
    mock.restoreAll();
  }
});
