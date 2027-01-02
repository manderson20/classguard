// The top sites, searches and videos: what counts as one item, and that nothing used by
// fewer than five students is ever named. Needs the migrated test database and Redis
// that CI provides.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const HAS_DB = !!process.env.DATABASE_URL;
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

const tag = `wa${Date.now().toString(36)}`;
const P = {}, S = {}, roles = [];
let query, server, base;
const day = ago => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const DAYS = `from=${day(12)}&to=${day(8)}`;

async function call(who, url) {
  const token = require('jsonwebtoken').sign({ userId: P[who].id, email: P[who].email, role: P[who].role }, require('../src/config').jwt.secret);
  const res = await fetch(`${base}/w${url}`, { headers: { authorization: `Bearer ${token}` } });
  const body = Buffer.from(await res.arrayBuffer());
  return { status: res.status, body, text: body.toString(), json: () => JSON.parse(body.toString()) };
}
const list = async (who, kind, more = '') => {
  const res = await call(who, `?kind=${kind}&${DAYS}${more}`);
  assert.equal(res.status, 200, res.text);
  return res.json();
};
const named = (found, text) => found.items.find(i => i.name.includes(text));
const visit = (who, url, { title = '', action = 'allowed', closed = false } = {}) => query(
  'INSERT INTO browser_history (user_id, url, title, action, closed, visited_at) VALUES ($1, $2, $3, $4, $5, $6)', [P[who].id, url, title, action, closed, `${day(10)}T15:00:00Z`]);

before(async () => {
  if (!HAS_DB) return;
  ({ query } = require('../src/db'));
  const app = require('express')();
  app.use('/w', require('../src/routes/webActivity'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;

  for (const name of ['high', 'middle', 'tiny']) S[name] = (await query('INSERT INTO schools (name) VALUES ($1) RETURNING id', [`${name} ${tag}`])).rows[0].id;
  const person = async (name, role, school) => {
    P[name] = (await query('INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id, email, role', [`${name}.${tag}@example.org`, name, role])).rows[0];
    if (school) await query(`INSERT INTO user_schools (user_id, school_id, source) VALUES ($1, $2, 'manual')`, [P[name].id, S[school]]);
  };
  for (let i = 1; i <= 6; i += 1) { await person(`high${i}`, 'student', 'high'); await person(`middle${i}`, 'student', 'middle'); }
  await person('tiny1', 'student', 'tiny');
  await person('boss', 'superadmin');
  await person('teacher', 'teacher', 'high');
  await person('principal', 'staff');
  const { rows: [role] } = await query('INSERT INTO custom_roles (name) VALUES ($1) RETURNING id', [`Principal ${tag}`]);
  roles.push(role.id);
  await query(`INSERT INTO custom_role_permissions (role_id, permission_key) VALUES ($1, 'web_activity.view')`, [role.id]);
  await query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [P.principal.id, role.id]);
  await query('INSERT INTO role_limits (user_id, role_id) VALUES ($1, $2)', [P.principal.id, role.id]);
  await query('INSERT INTO role_places (user_id, role_id, school_id, name) VALUES ($1, $2, $3, $4)', [P.principal.id, role.id, S.high, 'high']);

  for (let i = 1; i <= 6; i += 1) {
    // The same site, written in different ways.
    await visit(`high${i}`, [`https://www.five-${tag}.example/a`, `http://FIVE-${tag}.example:8080/b?x=https://else.example/`, `https://five-${tag}.example?c`][i % 3]);
    if (i <= 4) await visit(`high${i}`, `https://four-${tag}.example/`);
    await visit(`middle${i}`, `https://middle-${tag}.example/`, { action: 'blocked' });
    // The same search, and the same video.
    await visit(`high${i}`, [`https://www.google.com/search?q=What%27s+${tag}&oq=x`, `https://www.google.com/search?oq=secret&q=what%27s%20${tag}#top`, `https://www.bing.com/search?q=what%27s+${tag}`][i % 3]);
    await visit(`high${i}`, [`https://www.youtube.com/watch?v=${tag}ab&t=3`, `https://youtu.be/${tag}ab?si=z`, `https://m.youtube.com/shorts/${tag}ab`][i % 3], { title: i === 1 ? 'YouTube' : `(3) Volcanoes ${tag} - YouTube` });
  }
  // One student, many times, and lines that are about closing a page.
  for (let i = 0; i < 7; i += 1) await visit('high1', `https://www.google.com/search?q=lonely+${tag}`);
  for (let i = 1; i <= 6; i += 1) await visit(`high${i}`, `https://closed-${tag}.example/`, { closed: true });
  await visit('high1', `https://five-${tag}.example/again`, { action: 'blocked' });
  await visit('teacher', `https://four-${tag}.example/`); // staff don't make it five
  await visit('tiny1', `https://tiny-${tag}.example/`);
});

after(async () => {
  if (!HAS_DB) return;
  const ids = Object.values(P).map(p => p.id);
  await query('DELETE FROM browser_history WHERE user_id = ANY($1)', [ids]);
  await query('UPDATE users SET is_active = false WHERE id = ANY($1)', [ids]);
  await query('DELETE FROM custom_roles WHERE id = ANY($1)', [roles]);
  await query('DELETE FROM schools WHERE id = ANY($1)', [Object.values(S)]);
  server.close();
});

test('a site counts once however its address is written, and fewer than five students stay unnamed', options, async () => {
  const found = await list('boss', 'sites', `&school=${S.high}`);
  assert.deepEqual(named(found, `five-${tag}`), { name: `five-${tag}.example`, students: 6, visits: 7, blocked: 1 });
  assert.equal(named(found, `four-${tag}`), undefined);
  assert.equal(named(found, `closed-${tag}`), undefined);
  assert.equal(found.students, 6);
  assert.equal(found.fewest, 5);
  // When history starts later than the question: never a moment before it. Other tests add
  // and delete visits at the same time, so the exact moment isn't known here.
  const { since } = (await call('boss', `?kind=sites&from=${day(360)}&to=${day(8)}`)).json();
  assert.ok(since === null || new Date(since) > new Date(day(360)), String(since));
  assert.ok(found.items.every(i => i.students >= 5));
  assert.equal(found.different - found.hidden, found.items.length);
});

test('searches: capitals, signs and search engines don\'t matter, and one student alone never shows', options, async () => {
  const found = await list('boss', 'searches', `&school=${S.high}`);
  assert.deepEqual(found.items, [{ name: `what's ${tag}`, where: ['Bing', 'Google'], students: 6, visits: 6, blocked: 0 }]);
  assert.equal(found.hidden, 1);
  assert.doesNotMatch(JSON.stringify(found), /lonely|secret/);
});

test('videos: every kind of address of one video counts as that video, by its title', options, async () => {
  const found = await list('boss', 'videos', `&school=${S.high}`);
  assert.deepEqual(found.items, [{ name: `Volcanoes ${tag}`, url: `https://www.youtube.com/watch?v=${tag}ab`, students: 6, visits: 6, blocked: 0 }]);
});

test('a school with too few students shows no totals either', options, async () => {
  const found = await list('boss', 'sites', `&school=${S.tiny}`);
  assert.deepEqual([found.few, found.items, found.students, found.visits, found.hidden], [true, [], undefined, undefined, undefined]);
});

test('a role limited to one school never sees another one', options, async () => {
  for (const more of ['', `&school=${S.high}`]) {
    const found = await list('principal', 'sites', more);
    assert.ok(named(found, `five-${tag}`));
    assert.equal(found.students, 6);
    assert.doesNotMatch(JSON.stringify(found), /middle/);
  }
  assert.equal((await list('principal', 'sites', `&school=${S.middle}`)).few, true);
  const file = await call('principal', `/export?format=csv&${DAYS}`);
  assert.match(file.text, new RegExp(`five-${tag}`));
  assert.doesNotMatch(file.text, /middle|lonely|four-/);
  assert.ok(named(await list('boss', 'sites', `&school=${S.middle}`), `middle-${tag}`));
});

test('files, permission and bad questions', options, async () => {
  const pdf = await call('boss', `/export?format=pdf&${DAYS}&school=${S.high}`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
  for (const who of ['teacher', 'high1']) assert.equal((await call(who, `?kind=sites&${DAYS}`)).status, 403);
  for (const bad of ['?kind=nothing&' + DAYS, '?kind=constructor&' + DAYS, '?kind=sites', `?kind=sites&from=${day(1)}&to=${day(2)}`, '?kind=sites&from=2020-01-01&to=2026-01-01', `/export?format=exe&${DAYS}`]) {
    assert.equal((await call('boss', bad)).status, 400, bad);
  }
  for (const school of ['x', '00000000-0000-4000-8000-000000000000']) assert.equal((await call('boss', `?kind=sites&${DAYS}&school=${school}`)).status, 404);
});
