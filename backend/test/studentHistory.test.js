// The export of one student's browsing history. Who may make it for whom is in
// places.test.js. Needs the migrated test database and Redis that CI provides.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib   = require('node:zlib');
const HAS_DB = !!process.env.DATABASE_URL;
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };
const history = require('../src/services/studentHistory');

// What a PDF from pdfkit says, without the places where a line is broken.
function textOf(pdf) {
  let out = '';
  for (let at = 0; (at = pdf.indexOf('stream\n', at)) >= 0; at += 7) {
    if (pdf.subarray(at - 3, at).toString() === 'end') continue;
    try {
      const page = zlib.inflateSync(pdf.subarray(at + 7, pdf.indexOf('endstream', at))).toString('latin1');
      for (const [, hex] of page.matchAll(/<([0-9a-f]+)>/g)) out += Buffer.from(hex, 'hex').toString('latin1');
    } catch { /* not a page */ }
  }
  return out;
}

// Days in the past, because an export never goes past now.
const day = n => new Date(Date.now() - (20 - n) * 86_400_000).toISOString().slice(0, 10);
const words = d => new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
const tag = `h${Date.now().toString(36)}`, P = {}, roles = [];
let query, server, base;
async function call(who, url) {
  const token = require('jsonwebtoken').sign({ userId: P[who].id, email: P[who].email, role: P[who].role }, require('../src/config').jwt.secret);
  const res = await fetch(base + url, { headers: { authorization: `Bearer ${token}` } });
  const body = Buffer.from(await res.arrayBuffer());
  return { status: res.status, type: res.headers.get('content-type'), body, text: body.toString() };
}
const audits = async () => (await query(`SELECT viewer_email, detail FROM device_view_audit WHERE student_id = $1 AND action = 'history_exported' ORDER BY created_at`, [P.student.id])).rows;

before(async () => {
  if (!HAS_DB) return;
  ({ query } = require('../src/db'));
  const app = require('express')();
  app.use('/h', require('../src/routes/studentHistory'));
  app.use('/extension', require('../src/routes/extension'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const [name, role] of [['boss', 'superadmin'], ['teacher', 'teacher'], ['clerk', 'staff'], ['student', 'student'], ['other', 'student']]) {
    P[name] = (await query('INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING *', [`${name}.${tag}@example.org`, `=${name} ${tag}`, role])).rows[0];
  }
  const { rows: [role] } = await query('INSERT INTO custom_roles (name) VALUES ($1) RETURNING id', [`Records ${tag}`]);
  roles.push(role.id);
  await query(`INSERT INTO custom_role_permissions (role_id, permission_key) VALUES ($1, 'history_export.view')`, [role.id]);
  await query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [P.clerk.id, role.id]);
  const add = (who, at, url, title, action, reason, closed) => query(
    'INSERT INTO browser_history (user_id, visited_at, url, title, action, block_reason, closed) VALUES ($1,$2,$3,$4,$5,$6,$7)', [P[who].id, at, url, title, action, reason, closed]);
  await add('student', `${day(4)}T15:00:00Z`, 'https://before.example/', 'The day before', 'allowed', null, false);
  await add('student', `${day(5)}T15:00:00Z`, 'https://news.example/a?x="1",2', 'News, "today"', 'allowed', null, false);
  await add('student', `${day(5)}T15:01:00Z`, 'https://news.example/a', 'Closed page', null, null, true);
  await add('student', `${day(5)}T15:02:00Z`, 'https://games.example/', '=HYPERLINK("x")', 'blocked', 'category:online_games', false);
  await add('student', `${day(5)}T15:03:00Z`, 'https://old.example/', 'Older line 你', null, null, null);
  await add('student', `${day(7)}T15:00:00Z`, 'https://after.example/', 'The day after', 'allowed', null, false);
  await add('other', `${day(5)}T15:00:00Z`, 'https://private.example/', 'Someone else', 'allowed', null, false);
});

after(async () => {
  if (!HAS_DB) return;
  const ids = Object.values(P).map(p => p.id);
  await query('DELETE FROM browser_history WHERE user_id = ANY($1)', [ids]);
  await query('UPDATE users SET is_active = false WHERE id = ANY($1)', [ids]);
  await query('DELETE FROM custom_roles WHERE id = ANY($1)', [roles]);
  server.close();
});

const DAYS = `from=${day(5)}&to=${day(6)}`;

test('the spreadsheet has the chosen days of this student, oldest first, and no formulas', options, async () => {
  const body = JSON.parse((await call('boss', `/h/${P.student.id}?${DAYS}`)).text);
  assert.deepEqual([body.pages, body.blocked, body.unsure, body.pdf], [3, 1, 1, true]);
  const { status, text } = await call('boss', `/h/${P.student.id}/export?${DAYS}&format=csv`);
  assert.equal(status, 200);
  const [head, ...lines] = text.trim().split('\r\n');
  assert.match(head, /"Date","Time","Student","Email","Result","Why blocked","Page","Address"/);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^"\d{4}-\d\d-\d\d","\d\d:00:00","'=student .*"Opened","","News, ""today""","https:\/\/news\.example\/a\?x=""1"",2"$/);
  assert.match(lines[1], /"Blocked","category online games","'=HYPERLINK\(""x""\)"/);
  assert.match(lines[2], /"Opened or closed","","Older line 你"/);
});

test('the PDF says whose history it is, what is in it and who made it', options, async () => {
  const { status, type, body } = await call('clerk', `/h/${P.student.id}/export?${DAYS}&format=pdf`);
  assert.deepEqual([status, type], [200, 'application/pdf']);
  const text = textOf(body);
  for (const part of [P.student.email, `${words(day(5))} to ${words(day(6))}`, '3 pages, 1 of them blocked', `by =clerk ${tag}`, 'https://games.example/', 'category online games', 'Older line ?', 'Page 1 of 1']) {
    assert.ok(text.includes(part), part);
  }
  assert.doesNotMatch(text, /before\.example|after\.example|private\.example|Closed page/);
});

test('every export is recorded, and nobody gets one without the permission', options, async () => {
  const before_ = (await audits()).length;
  for (const who of ['teacher', 'student']) for (const url of [`/h/${P.student.id}?${DAYS}`, `/h/${P.student.id}/export?${DAYS}&format=csv`]) assert.equal((await call(who, url)).status, 403, who);
  for (const bad of ['format=doc', 'format=csv&from=2027-02-31', `format=csv&from=${day(7)}`, 'format=csv&from=']) {
    const q = new URLSearchParams(`${DAYS}`); for (const [k, v] of new URLSearchParams(bad)) q.set(k, v);
    assert.equal((await call('boss', `/h/${P.student.id}/export?${q}`)).status, 400, bad);
  }
  for (const id of [P.teacher.id, 'x', '00000000-0000-4000-8000-000000000000']) assert.equal((await call('boss', `/h/${id}/export?${DAYS}&format=csv`)).status, 404, id);
  assert.equal((await audits()).length, before_, 'nothing was exported');
  await call('clerk', `/h/${P.student.id}/export?${DAYS}&format=csv`);
  assert.deepEqual((await audits()).at(-1), { viewer_email: P.clerk.email, detail: { days: `${day(5)} to ${day(6)}`, file: 'Spreadsheet', pages: 3, blocked: 1 } });
});

test('a long history comes complete, and is too much for a PDF', options, async () => {
  // Several at the same moment, across the batches that are read.
  await query(`INSERT INTO browser_history (user_id, visited_at, url, closed) SELECT $1, $3::timestamptz + (i / 7) * INTERVAL '1 microsecond', 'https://n' || i || '.example/', false FROM generate_series(1, $2::int) i`,
    [P.other.id, history.MAX_IN_PDF + 1, `${day(8)}T12:00:00Z`]);
  const url = f => `/h/${P.other.id}/export?from=${day(8)}&to=${day(8)}&format=${f}`;
  const { text } = await call('boss', url('csv'));
  assert.equal(new Set(text.match(/n\d+\.example/g)).size, history.MAX_IN_PDF + 1);
  assert.equal(text.trim().split('\r\n').length, history.MAX_IN_PDF + 2);
  const pdf = await call('boss', url('pdf'));
  assert.equal(pdf.status, 400);
  assert.match(pdf.text, /fewer days/);
});

test('closing a page is recorded as that, and isn\'t a visit on the Browser History page', options, async () => {
  const { insertBrowserHistoryBatch } = require('../src/services/scheduler');
  const row = (event, minute) => ({ student_id: P.other.id, url: `https://${event}.example/`, event, ts: String(Date.parse(`${day(9)}T12:00:00Z`) + minute * 60_000) });
  await insertBrowserHistoryBatch([row('navigation', 0), row('closed', 1)]);
  const { rows } = await query(`SELECT url, closed FROM browser_history WHERE user_id = $1 AND visited_at >= $2 ORDER BY visited_at`, [P.other.id, day(9)]);
  assert.deepEqual(rows.map(r => r.closed), [false, true]);
  const { text } = await call('boss', `/extension/browser-history?student_id=${P.other.id}&from=${day(9)}T00:00:00Z&to=${day(10)}T00:00:00Z`);
  assert.deepEqual(JSON.parse(text).results.map(r => r.url), ['https://navigation.example/']);
});
