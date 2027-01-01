// The live class page through the real API, database and Redis. Needs DATABASE_URL.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const HAS_DB = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };
process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

let redis, server, base, pool, jwt, config, live, resolver, events, cls, lesson;
const tag = `l${Date.now()}`;
const people = {};
const game = `game-${tag}.example`, lab = `lab-${tag}.example`;

async function call(who, method, path, body) {
  const p = people[who];
  const token = jwt.sign({ userId: p.id, email: p.email, role: p.role }, config.jwt.secret);
  const res = await fetch(`${base}${path}`, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const ok = async (...args) => { const r = await call(...args); assert.ok(r.status < 300, `${args.slice(0, 3)}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const refused = async (status, ...args) => assert.equal((await call(...args)).status, status, args.slice(0, 3).join(' '));
const policy = who => resolver.resolvePolicy(people[who].id);

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  redis = require('../src/redis');
  jwt = require('jsonwebtoken');
  config = require('../src/config');
  live = require('../src/services/liveClass');
  resolver = require('../src/services/policyResolver');
  events = require('../src/events');
  const express = require('express');
  const app = express();
  app.use(express.json());
  for (const [path, file] of [['classes', 'classes'], ['unblock-requests', 'unblockRequests'], ['chat', 'chat'], ['extension', 'extension']]) app.use(`/${path}`, require(`../src/routes/${file}`));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const [name, role] of [['main', 'teacher'], ['other', 'teacher'], ['admin', 'admin'], ['ann', 'student'], ['ben', 'student'], ['cal', 'student']]) {
    const { rows: [row] } = await pool.query(
      'INSERT INTO users (email, full_name, role, is_active) VALUES ($1, $2, $3, true) RETURNING id, email, role, full_name', [`${name}.${tag}@example.test`, `${name} ${tag}`, role]);
    people[name] = row;
  }
  ({ rows: [{ id: cls }] } = await pool.query("INSERT INTO classes (name, teacher_id, period) VALUES ($1, $2, '3') RETURNING id", [`Alpha ${tag}`, people.main.id]));
  for (const s of ['ann', 'ben']) await pool.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [cls, people[s].id]);
  await redis.hset('classguard:domain:category', game, 'gaming');
  lesson = await ok('main', 'POST', `/classes/${cls}/lessons`, { restriction_mode: 'focus', allowed_domains: ['example.org'] });
});

after(async () => {
  if (!HAS_DB) return;
  const ids = Object.values(people).map(p => p.id);
  await pool.query('DELETE FROM site_access WHERE created_by = ANY($1)', [ids]);
  await pool.query('DELETE FROM unblock_requests WHERE student_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM teacher_actions WHERE teacher_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM browser_history WHERE user_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM chat_threads WHERE created_by = ANY($1)', [ids]);
  await pool.query('DELETE FROM lesson_sessions WHERE class_id = $1', [cls]);
  await pool.query('DELETE FROM classes WHERE id = $1', [cls]);
  await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
  await redis.hdel('classguard:domain:category', game);
  await redis.del(...ids.map(id => `classguard:live:${id}`));
  await pool.end();
  redis.disconnect();
  server.close();
});

test('the page shows where students are, who is off task and who raised a hand', options, async () => {
  const studentId = people.ann.id, start = Date.now();
  assert.equal(await live.saw({ studentId, url: `https://${game}/a`, title: 'Game', ts: start }), start);
  assert.equal(await live.saw({ studentId, url: `https://${game}/b`, title: 'Game', ts: start + 60_000 }), start, 'still the same time off task');
  await ok('ann', 'POST', '/extension/raise-hand');
  let { students } = await ok('main', 'GET', `/classes/${cls}/live`);
  assert.equal(students[studentId].online, true);
  assert.equal(students[studentId].page.url, `https://${game}/b`);
  assert.equal(students[studentId].off_task_since, start);
  assert.ok(students[studentId].hand_at);
  assert.equal(students[people.ben.id].online, false);
  await refused(403, 'other', 'DELETE', `/classes/${cls}/raised-hands/${studentId}`);
  await refused(404, 'main', 'DELETE', `/classes/${cls}/raised-hands/${people.cal.id}`);
  await ok('main', 'DELETE', `/classes/${cls}/raised-hands/${studentId}`);
  assert.equal(await live.saw({ studentId, url: 'https://www.example.org/', title: 'Work', ts: Date.now() }), null);
  ({ students } = await ok('main', 'GET', `/classes/${cls}/live`));
  assert.equal(students[studentId].off_task_since, null);
  assert.equal(students[studentId].hand_at, null);
  await refused(403, 'other', 'GET', `/classes/${cls}/live`);
});

test('some students can have another filter, and a new filter for the class is for everyone', options, async () => {
  const path = `/classes/${cls}/student-filters`, ids = [people.ann.id, people.cal.id];
  await refused(403, 'other', 'PUT', path, { student_ids: ids, restriction_mode: 'monitor' });
  await refused(400, 'main', 'PUT', path, { student_ids: [], restriction_mode: 'monitor' });
  const { students } = await ok('main', 'PUT', path, { student_ids: ids, restriction_mode: 'block', blocked_domains: ['example.net'] });
  assert.equal(students[people.ann.id].filter.restriction_mode, 'block');
  assert.equal(students[people.cal.id], undefined, 'not in the class');
  assert.deepEqual((await policy('ann')).lessonDenyDomains, ['example.net']);
  assert.equal((await policy('ben')).mode, 'lesson');
  await ok('main', 'PUT', path, { student_ids: ids, reset: true });
  assert.equal((await policy('ann')).mode, 'lesson');
  await ok('main', 'PUT', path, { student_ids: ids, restriction_mode: 'monitor' });
  await ok('main', 'PATCH', `/classes/${cls}/lessons/${lesson.id}`, { restriction_mode: 'focus', allowed_domains: ['example.org'] });
  assert.equal((await policy('ann')).mode, 'lesson');
});

test('a site the teacher\'s own filter stopped can be let through', options, async () => {
  const path = `/classes/${cls}/allowed-sites`;
  await refused(403, 'other', 'POST', path, { site: lab });
  await refused(400, 'main', 'POST', path, { site: '?' });
  const done = await ok('main', 'POST', path, { site: `https://www.${lab}/page`, student_id: people.ann.id });
  assert.deepEqual(done, { host: lab, school_blocked: false });
  assert.ok((await policy('ben')).lessonAllowDomains.includes(lab));

  await ok('main', 'PATCH', `/classes/${cls}/lessons/${lesson.id}`, { restriction_mode: 'block', blocked_domains: ['example.net'], blocked_categories: ['gaming'] });
  const check = async () => (await ok('main', 'GET', `/classes/${cls}/check-site?site=${game}`)).blocked_by_class.length;
  const inChrome = () => require('../src/services/passiveMode').mayOpen(people.ann.id, `https://${game}/`);
  assert.equal(await check(), 2);
  assert.deepEqual(await inChrome(), { blocked: true, byTeacher: true, seconds: 0 });
  await ok('main', 'POST', path, { site: game });
  assert.equal(await check(), 0);
  assert.equal((await inChrome()).blocked, false);
});

test('a request for a blocked site can be for one student, and opens in the class', options, async () => {
  await ok('main', 'PATCH', `/classes/${cls}/lessons/${lesson.id}`, { restriction_mode: 'focus', allowed_domains: ['example.org'] });
  const ask = { domain: lab, class_id: cls, for_student_id: people.ann.id };
  await refused(404, 'other', 'POST', '/unblock-requests', ask);
  await refused(404, 'main', 'POST', '/unblock-requests', { ...ask, for_student_id: people.cal.id });
  await refused(400, 'main', 'POST', '/unblock-requests', { domain: lab, for_student_id: people.ann.id });
  await refused(400, 'ann', 'POST', '/unblock-requests', ask);
  const request = await ok('main', 'POST', '/unblock-requests', ask);
  await refused(409, 'main', 'POST', '/unblock-requests', ask);
  await ok('main', 'POST', '/unblock-requests', { ...ask, for_student_id: people.ben.id });
  const { requests } = await ok('admin', 'GET', '/unblock-requests?status=pending&limit=200');
  const seen = requests.find(r => r.id === request.id);
  assert.equal(seen.for_student_name, people.ann.full_name);

  const answer = new Promise(done => events.once('unblock:answered', done));
  await ok('admin', 'PATCH', `/unblock-requests/${request.id}`, { status: 'approved', target: 'student', target_id: people.ann.id, duration: 'today' });
  assert.deepEqual({ userId: people.main.id, status: 'approved' }, (({ userId, status }) => ({ userId, status }))(await answer));
  assert.ok((await policy('ann')).resolvedAllowDomains.includes(lab), 'open for the student');
  assert.ok(!(await policy('ben')).resolvedAllowDomains.includes(lab), 'not for the others');
  const snapshot = await ok('main', 'GET', `/classes/${cls}/live`);
  assert.equal(snapshot.requests.find(r => r.id === request.id).status, 'approved');
});

test('student chat can be turned off for a class', options, async () => {
  const thread = await ok('main', 'POST', '/chat/threads', { student_ids: [people.ann.id], type: 'direct', class_id: cls });
  const path = `/chat/threads/${thread.id}/messages`;
  await ok('ann', 'POST', path, { body: 'Hello' });
  await refused(403, 'ann', 'PATCH', `/classes/${cls}/live`, { student_chat: false });
  await refused(400, 'main', 'PATCH', `/classes/${cls}/live`, { student_chat: 'no' });
  assert.deepEqual(await ok('main', 'PATCH', `/classes/${cls}/live`, { student_chat: false }), { student_chat: false, off_task_alerts: true });
  await refused(403, 'ann', 'POST', path, { body: 'Hello' });
  await ok('main', 'POST', path, { body: 'Eyes up here' });
  const [found] = await ok('main', 'GET', `/chat/threads?class_id=${cls}`);
  assert.deepEqual(found.names, [people.ann.full_name]);
  await ok('main', 'PATCH', `/classes/${cls}/live`, { student_chat: true });
  await ok('ann', 'POST', path, { body: 'Thanks' });
});

test('timelines join visits to the same site', options, async () => {
  const at = m => new Date(new Date(lesson.started_at).getTime() + m * 1000);
  for (const [url, action, m] of [['https://example.org/a', null, 1], ['https://www.example.org/b', null, 2], [`https://${game}/`, 'blocked', 3], ['https://example.org/c', null, 5]]) {
    await pool.query('INSERT INTO browser_history (user_id, lesson_session_id, url, action, visited_at) VALUES ($1, $2, $3, $4, $5)', [people.ben.id, lesson.id, url, action, at(m)]);
  }
  const { students } = await ok('main', 'GET', `/classes/${cls}/timelines`);
  assert.deepEqual(students[people.ben.id].map(v => [v.site, v.blocked, v.to - v.from]), [['example.org', false, 2000], [game, true, 2000], ['example.org', false, 0]]);
  await refused(403, 'other', 'GET', `/classes/${cls}/timelines`);
});
