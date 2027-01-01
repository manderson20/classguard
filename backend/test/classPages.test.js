// My Classes and the class page through the real API and database: co-teachers,
// end times, archiving, combining, groups and the bell. Needs DATABASE_URL.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const HAS_DB = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };
process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

let server, base, pool, jwt, config, a, b;
const tag = `p${Date.now()}`;
const people = {};
const classes = [];

async function call(who, method, path, body) {
  const p = people[who];
  const token = jwt.sign({ userId: p.id, email: p.email, role: p.role }, config.jwt.secret);
  const res = await fetch(`${base}/classes${path}`, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const ok = async (...args) => { const r = await call(...args); assert.ok(r.status < 300, `${args.slice(0, 3)}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const refused = async (status, ...args) => assert.equal((await call(...args)).status, status, args.slice(0, 3).join(' '));
const members = async id => (await pool.query('SELECT u.full_name FROM class_members cm JOIN users u ON u.id = cm.student_id WHERE class_id = $1 ORDER BY 1', [id])).rows.map(r => r.full_name);

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  jwt = require('jsonwebtoken');
  config = require('../src/config');
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/classes', require('../src/routes/classes'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const [name, role] of [['main', 'teacher'], ['helper', 'teacher'], ['other', 'teacher'], ['ann', 'student'], ['ben', 'student'], ['cal', 'student']]) {
    const { rows: [row] } = await pool.query(
      'INSERT INTO users (email, full_name, role, is_active) VALUES ($1, $2, $3, true) RETURNING id, email, role, full_name', [`${name}.${tag}@example.test`, `${name} ${tag}`, role]);
    people[name] = row;
  }
  for (const [name, students] of [['Alpha', ['ann', 'ben']], ['Beta', ['ben', 'cal']]]) {
    const { rows: [cls] } = await pool.query("INSERT INTO classes (name, teacher_id, period) VALUES ($1, $2, '3') RETURNING id", [`${name} ${tag}`, people.main.id]);
    for (const s of students) await pool.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [cls.id, people[s].id]);
    classes.push(cls.id);
  }
  [a, b] = classes;
});

after(async () => {
  if (!HAS_DB) return;
  const ids = Object.values(people).map(p => p.id);
  await pool.query('DELETE FROM teacher_actions WHERE teacher_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM lesson_sessions WHERE class_id = ANY($1)', [classes]);
  await pool.query('DELETE FROM classes WHERE id = ANY($1)', [classes]);
  await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
  await pool.end();
  require('../src/redis').disconnect();
  server.close();
});

test('a co-teacher gets the class and its students, and no one else does', options, async () => {
  const { teacherOwnsStudent } = require('../src/services/teacherRoster');
  await refused(403, 'helper', 'GET', `/${a}`);
  await refused(400, 'main', 'POST', `/${a}/teachers`, { user_id: people.ann.id });
  await ok('main', 'POST', `/${a}/teachers`, { user_id: people.helper.id });

  const cls = await ok('helper', 'GET', `/${a}`);
  assert.equal(cls.is_main, false);
  assert.deepEqual(cls.teachers.map(t => [t.id, t.main]), [[people.main.id, true], [people.helper.id, false]]);
  assert.equal(await teacherOwnsStudent(people.helper.id, people.ann.id), true);
  assert.equal(await teacherOwnsStudent(people.helper.id, people.cal.id), false, 'only the class they share');
  assert.equal(await teacherOwnsStudent(people.other.id, people.ann.id), false);
  assert.deepEqual((await ok('helper', 'GET', '/')).map(c => c.id), [a]);
  assert.deepEqual((await ok('helper', 'GET', `/students?search=${tag}`)).map(s => s.id).sort(), [people.ann.id, people.ben.id].sort());

  // They teach it, but the class itself stays with its main teacher.
  const lesson = await ok('helper', 'POST', `/${a}/lessons`, { restriction_mode: 'monitor' });
  await ok('main', 'DELETE', `/${a}/lessons/${lesson.id}`);
  await refused(403, 'helper', 'POST', `/${a}/teachers`, { user_id: people.other.id });
  await refused(403, 'helper', 'PATCH', `/${a}/archive`, { archived: true });
  await refused(403, 'other', 'DELETE', `/${a}/teachers/${people.helper.id}`);
  await ok('helper', 'DELETE', `/${a}/teachers/${people.helper.id}`);
  await refused(403, 'helper', 'GET', `/${a}`);
});

test('someone who sees every class gets the same page, and acts only where they may', options, async () => {
  const { rows: [boss] } = await pool.query("INSERT INTO users (email, full_name, role) VALUES ($1, $2, 'admin') RETURNING id, email, role", [`boss.${tag}@example.test`, `boss ${tag}`]);
  const { rows: [viewer] } = await pool.query("INSERT INTO users (email, full_name, role) VALUES ($1, $2, 'staff') RETURNING id, email, role", [`viewer.${tag}@example.test`, `viewer ${tag}`]);
  Object.assign(people, { boss, viewer });
  const { rows: [role] } = await pool.query('INSERT INTO custom_roles (name) VALUES ($1) RETURNING id', [`Viewer ${tag}`]);
  try {
    await pool.query("INSERT INTO custom_role_permissions (role_id, permission_key) SELECT $1, unnest('{classes.view,my_classes.view,my_classes.edit}'::text[])", [role.id]);
    await pool.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [viewer.id, role.id]);

    const teacher = await ok('main', 'GET', `/${a}`);
    const admin = await ok('boss', 'GET', `/${a}`);
    assert.deepEqual(Object.keys(admin).sort(), Object.keys(teacher).sort());
    assert.deepEqual([teacher.may_teach, admin.may_teach], [true, true]);
    assert.ok((await ok('boss', 'GET', '/')).some(c => c.id === a));

    assert.equal((await ok('viewer', 'GET', `/${a}`)).may_teach, false);
    await refused(403, 'viewer', 'POST', `/${a}/lessons`, { restriction_mode: 'monitor' });
    await ok('main', 'POST', `/${a}/teachers`, { user_id: viewer.id });
    assert.equal((await ok('viewer', 'GET', `/${a}`)).may_teach, true);
    await ok('main', 'DELETE', `/${a}/teachers/${viewer.id}`);
  } finally {
    await pool.query('DELETE FROM custom_roles WHERE id = $1', [role.id]);
  }
});

test('a class ends when the teacher says, and the time can change', options, async () => {
  for (const ends of [0, 1000, 'soon', 2.5]) await refused(400, 'main', 'POST', `/${a}/lessons`, { restriction_mode: 'monitor', ends });
  const lesson = await ok('main', 'POST', `/${a}/lessons`, { restriction_mode: 'block', blocked_domains: ['games.example'], ends: 45 });
  const left = at => Math.round((new Date(at) - Date.now()) / 60000);
  assert.equal(left(lesson.ends_at), 45);

  const later = await ok('main', 'PATCH', `/${a}/lessons/${lesson.id}`, { ends: 90 });
  assert.equal(left(later.ends_at), 90);
  assert.deepEqual(later.blocked_domains, ['games.example'], 'the filter stays');
  const other = await ok('main', 'PATCH', `/${a}/lessons/${lesson.id}`, { restriction_mode: 'monitor' });
  assert.equal(left(other.ends_at), 90, 'changing the filter keeps the time');
  assert.equal((await ok('main', 'PATCH', `/${a}/lessons/${lesson.id}`, { ends: 'open' })).ends_at, null);

  const mine = (await ok('main', 'GET', '/')).find(c => c.id === a);
  assert.equal(mine.active_lesson.id, lesson.id);
  assert.equal(mine.start_ends, '45');
  await ok('main', 'DELETE', `/${a}/lessons/${lesson.id}`);
});

test('the bell: the period of the class, or whichever is going on', options, async () => {
  const { bells } = require('../src/services/classSchedule');
  const { rows: [had] } = await pool.query('SELECT id FROM bell_schedules WHERE is_default');
  const schedule = had?.id || (await pool.query("INSERT INTO bell_schedules (name, is_default) VALUES ($1, true) RETURNING id", [tag])).rows[0].id;
  const { rows: added } = await pool.query(
    `INSERT INTO bell_schedule_periods (schedule_id, period_label, start_time, end_time, days_of_week)
     VALUES ($1, '3', '10:00', '10:50', '{1}'), ($1, '4', '11:00', '11:50', '{1}') RETURNING id`, [schedule]);
  const schoolTime = require('../src/services/schoolTime');
  const zone = await schoolTime.getTimeZone();
  const at = async time => (await pool.query("SELECT ('2027-01-11 ' || $1)::timestamp AT TIME ZONE $2 AS at", [time, zone])).rows[0].at; // a Monday
  const get = async time => (await bells([a], await at(time))).get(a);
  try {
    const during = await get('10:20');
    assert.equal(+during.bell_at, +(await at('10:50')));
    assert.equal(+during.period_times.starts_at, +(await at('10:00')));
    assert.equal(+(await get('11:10')).bell_at, +(await at('11:50')), 'another period is going on');
    assert.equal((await get('10:55')).bell_at, null, 'between periods');
    assert.equal((await bells([a], new Date(+(await at('10:20')) + 86_400_000))).get(a).period_times, null, 'not on Tuesdays');
  } finally {
    await pool.query('DELETE FROM bell_schedule_periods WHERE id = ANY($1)', [added.map(r => r.id)]);
    if (!had) await pool.query('DELETE FROM bell_schedules WHERE id = $1', [schedule]);
  }
});

test('groups hold students of the class, and lose the ones who leave it', options, async () => {
  const [group] = await ok('main', 'POST', `/${a}/groups`, { name: 'Lab 1', student_ids: [people.ann.id, people.ben.id, people.cal.id] });
  assert.deepEqual([...group.student_ids].sort(), [people.ann.id, people.ben.id].sort(), 'cal is not in this class');
  await refused(409, 'main', 'POST', `/${a}/groups`, { name: 'lab 1' });
  await refused(403, 'other', 'POST', `/${a}/groups`, { name: 'x' });
  await refused(404, 'main', 'PUT', `/${b}/groups/${group.id}`, { name: 'x' });
  await pool.query('DELETE FROM class_members WHERE class_id = $1 AND student_id = $2', [a, people.ben.id]);
  assert.deepEqual((await ok('main', 'GET', `/${a}`)).groups[0].student_ids, [people.ann.id]);
  await pool.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [a, people.ben.id]);
  assert.deepEqual(await ok('main', 'DELETE', `/${a}/groups/${group.id}`), []);
});

test('combined classes share their students until they are separated', options, async () => {
  const names = (...who) => who.map(w => people[w].full_name).sort();
  const { refreshCombined } = require('../src/services/rosterSync');
  await refused(403, 'other', 'POST', `/${a}/combine`, { class_id: b });
  await ok('main', 'POST', `/${a}/combine`, { class_id: b });
  assert.deepEqual(await members(a), names('ann', 'ben', 'cal'));
  assert.deepEqual((await ok('main', 'GET', '/')).map(c => c.id), [a]);
  assert.equal((await ok('main', 'GET', '/?archived=1')).find(c => c.id === b).merged_into, a);
  await refused(409, 'main', 'PATCH', `/${b}/archive`, { archived: false });

  // A change in the other class's roster follows.
  await pool.query('DELETE FROM class_members WHERE class_id = $1 AND student_id = $2', [b, people.cal.id]);
  await refreshCombined();
  assert.deepEqual(await members(a), names('ann', 'ben'));
  await pool.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [b, people.cal.id]);
  await refreshCombined();

  await ok('main', 'DELETE', `/${a}/combine/${b}`);
  assert.deepEqual(await members(a), names('ann', 'ben'), 'ben was in both');
  assert.deepEqual(await members(b), names('ben', 'cal'));
});

test('archiving ends the class and it can come back', options, async () => {
  const lesson = await ok('main', 'POST', `/${b}/lessons`, { restriction_mode: 'monitor' });
  await ok('main', 'PATCH', `/${b}/archive`, { archived: true });
  const { rows: [row] } = await pool.query('SELECT is_active FROM lesson_sessions WHERE id = $1', [lesson.id]);
  assert.equal(row.is_active, false);
  assert.ok(!(await ok('main', 'GET', '/')).some(c => c.id === b));
  await refused(409, 'main', 'POST', `/${b}/lessons`, { restriction_mode: 'monitor' });
  await ok('main', 'PATCH', `/${b}/archive`, { archived: false });
  assert.ok((await ok('main', 'GET', '/')).some(c => c.id === b));
});

test('Check a Website tells the class filter from the school', options, async () => {
  const check = async site => ok('main', 'GET', `/${a}/check-site?site=${encodeURIComponent(site)}`);
  const all = ['ann', 'ben'].map(w => people[w].full_name);
  await refused(400, 'main', 'GET', `/${a}/check-site?site=nothing`);
  const lesson = await ok('main', 'POST', `/${a}/lessons`, { restriction_mode: 'focus', allowed_domains: ['listed.example'] });
  assert.deepEqual((await check('https://www.listed.example/page')).blocked_by_class, []);
  assert.deepEqual((await check('unlisted.example')).blocked_by_class, all);
  await ok('main', 'PATCH', `/${a}/lessons/${lesson.id}`, { restriction_mode: 'block', blocked_domains: ['listed.example'] });
  assert.deepEqual((await check('sub.listed.example')).blocked_by_class, all);
  await ok('main', 'DELETE', `/${a}/lessons/${lesson.id}`);
  const free = await check('listed.example');
  assert.deepEqual([free.blocked_by_class, free.blocked_by_school, free.students], [[], [], 2]);
});
