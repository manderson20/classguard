// ClassGuard Usage: how staff use ClassGuard, and who changed what. Needs the
// migrated test database and Redis that CI provides.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path   = require('node:path');
const { pathToFileURL } = require('node:url');
const HAS_DB = !!process.env.DATABASE_URL;
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

const usage = require('../src/services/usage');
const changeLog = require('../src/services/changeLog');
const { describe: say, areaFor, WAIT_MS } = require('../src/middleware/changeRecorder');

test('every page has a name in the counts', async () => {
  const { PAGE_ACCESS } = await import(pathToFileURL(path.join(__dirname, '../../frontend/src/lib/access.js')));
  assert.deepEqual(Object.keys(PAGE_ACCESS).filter(p => !usage.pageName(p)), [], 'add these pages to PAGES in services/usage.js');
  assert.equal(usage.pageName('/admin/users/0b5c'), 'Users');
  assert.equal(usage.pageName('/admin/dhcpv6'), 'DHCPv6');
  for (const odd of [null, {}, '', '/', '/admin/nothing', '/nothing', 'javascript:1']) assert.equal(usage.pageName(odd), null);
});

test('every area in the change list has a name', () => {
  for (const [action, [area]] of Object.entries(changeLog.OWN)) assert.ok(changeLog.areaName(area), `${action}: ${area}`);
});

test('a change is described without what was typed', () => {
  const is = (text, ...change) => assert.equal(say(...change), text);
  is('Added a policy: Testing Week', 'POST', 'policies', '/', null, { name: 'Testing Week' });
  is('Changed a policy: High School 2', 'PATCH', 'policies', '/:id', 'High School', { name: 'High School 2' });
  is('Deleted a policy: High School', 'DELETE', 'policies', '/:id', 'High School', {});
  is('Added a rule (example.org) to High School', 'POST', 'policies', '/:id/rules', 'High School', { domain: 'example.org' });
  is('Removed a rule from High School', 'DELETE', 'policies', '/:id/rules/:ruleId', 'High School');
  is('Changed a subnet: Student Wi-Fi', 'PUT', 'dhcp', '/subnets/:id', 'Student Wi-Fi', { pool_end: '10.0.0.9' });
  is('Changed the schools of Ann Lee', 'PUT', 'users', '/:id/schools', 'Ann Lee', { schools: [] });
  is('Approved an unblock request: example.com', 'PATCH', 'unblock-requests', '/:id', 'example.com', { status: 'approved' });
  is('Synced Chromebooks', 'POST', 'integrations', '/sync/google-devices', null, {});
  is('Changed the settings', 'PUT', 'settings', '/', null, { smtp_password: 'hunter2' });
  is('Changed the password of a person: Ann Lee', 'PUT', 'users', '/:id/password', 'Ann Lee', { password: 'hunter2' });
});

test('classroom use and looking are not changes', () => {
  const area = (allowedBy, baseUrl = '/api/v1/x') => areaFor({ allowedBy, baseUrl });
  assert.equal(area('my_classes.edit'), null);
  assert.equal(area('class_control.edit'), null);
  assert.equal(area('passive_results.view'), null);
  assert.equal(area(undefined), null);
  assert.equal(area('penalty_box_release.edit'), 'penalty_box_requests');
  assert.equal(area('dhcp.edit'), 'dhcp');
  assert.equal(area('superadmin', '/api/v1/custom-roles'), 'roles');
});

const tag = `us${Date.now().toString(36)}`;
const P = {};
let base, server, query, redis, jwt, config, A, B, role;

const insert = async (table, row) => (await query(
  `INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`)}) RETURNING *`, Object.values(row))).rows[0];
async function person(name, role, school) {
  P[name] = await insert('users', { email: `${name}.${tag}@example.org`, full_name: `${name} ${tag}`, role, google_id: `${tag}-${name}` });
  if (school) await insert('user_schools', { user_id: P[name].id, school_id: school.id, source: 'manual' });
}
async function call(who, method, url, body, more = {}) {
  const p = P[who];
  const token = jwt.sign({ userId: p.id, email: p.email, role: p.role, ...more }, config.jwt.secret);
  const res = await fetch(base + url, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}

before(async () => {
  if (!HAS_DB) return;
  const express = require('express');
  ({ query } = require('../src/db'));
  redis = require('../src/redis');
  jwt = require('jsonwebtoken');
  config = require('../src/config');
  A = await insert('schools', { name: `A ${tag}` });
  B = await insert('schools', { name: `B ${tag}` });
  await person('boss', 'superadmin');
  await person('ann', 'teacher', A);
  await person('bob', 'teacher', B);
  await person('idle', 'teacher', A);
  await person('kid', 'student', A);
  await person('limited', 'staff');
  await person('plain', 'staff');
  const cls = await insert('classes', { name: `Class ${tag}`, teacher_id: P.ann.id, school_id: A.id });
  const ago = (d) => new Date(Date.now() - d * 86_400_000);
  await insert('lesson_sessions', { class_id: cls.id, teacher_id: P.ann.id, started_at: ago(0), is_active: false });
  await insert('lesson_sessions', { class_id: cls.id, teacher_id: P.ann.id, started_at: ago(40), is_active: false });
  // The bell schedule started these, so the teacher did nothing.
  await insert('lesson_sessions', { class_id: cls.id, teacher_id: P.idle.id, started_at: ago(0), is_active: false, auto_started: true });
  await insert('screen_lock_history', { student_id: P.kid.id, staff_id: P.bob.id });
  await insert('screen_lock_history', { student_id: P.kid.id, staff_id: P.idle.id, admin_id: P.boss.id });
  await insert('unblock_requests', { domain: `${tag}.example.org`, student_id: P.kid.id });
  role = await insert('custom_roles', { name: `Use ${tag}` });
  await insert('custom_role_permissions', { role_id: role.id, permission_key: 'staff_analytics.view' });
  await insert('user_roles', { user_id: P.limited.id, role_id: role.id });
  await insert('role_limits', { user_id: P.limited.id, role_id: role.id });
  await insert('role_places', { user_id: P.limited.id, role_id: role.id, school_id: A.id, name: A.name });

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.claims = jwt.decode(req.headers.authorization?.slice(7) || ''); next(); });
  app.use(require('../src/middleware/changeRecorder').changeRecorder);
  for (const [at, file] of [['analytics', 'analytics'], ['groups', 'groups'], ['custom-roles', 'customRoles'], ['policies', 'policies'], ['settings', 'settings']]) app.use(`/api/v1/${at}`, require(`../src/routes/${file}`));
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});

after(async () => {
  if (!HAS_DB) return;
  server.close();
  const ids = Object.values(P).map(p => p.id);
  await query('DELETE FROM audit_log WHERE actor_id = ANY($1)', [ids]);
  await query('DELETE FROM lesson_sessions WHERE teacher_id = ANY($1)', [ids]);
  await query('DELETE FROM classes WHERE teacher_id = ANY($1)', [ids]);
  await query('DELETE FROM unblock_requests WHERE domain LIKE $1', [`%${tag}%`]);
  await query('DELETE FROM groups WHERE name LIKE $1', [`%${tag}%`]);
  await query('DELETE FROM custom_roles WHERE name LIKE $1', [`%${tag}%`]);
  await query('DELETE FROM users WHERE id = ANY($1)', [ids]);
  await query('DELETE FROM schools WHERE id = ANY($1)', [[A.id, B.id]]);
  redis.disconnect();
});

test('the overview counts what staff did, by feature and building', options, async () => {
  const { body } = await call('boss', 'GET', `/analytics/usage?days=30&school=${A.id}`);
  assert.equal(body.staff, 2);
  assert.equal(body.used, 1);
  assert.deepEqual(body.buildings.map(b => [b.name, b.used, b.staff]), [[A.name, 1, 2]]);
  const live = body.features.find(f => f.key === 'live_class');
  assert.deepEqual([live.staff, live.uses, live.before], [1, 1, 1]);
  assert.equal(body.features.find(f => f.key === 'screen_locks').uses, 0);
  assert.equal(body.weeks.at(-1).staff, 1);
  const year = (await call('boss', 'GET', `/analytics/usage?days=year&school=${A.id}`)).body;
  assert.equal(year.used_before, null);
  assert.ok(!JSON.stringify(body).includes(P.kid.id));
});

test('a page that someone opens counts once per person and day, and never while viewing as them', options, async () => {
  for (let i = 0; i < 2; i++) assert.equal((await call('idle', 'POST', '/analytics/page', { page: '/classes/123' })).status, 204);
  await call('idle', 'POST', '/analytics/page', { page: '/made/up' });
  await call('bob', 'POST', '/analytics/page', { page: '/classes' }, { impersonatedBy: { id: P.boss.id } });
  assert.equal((await call('kid', 'POST', '/analytics/page', { page: '/classes' })).status, 403);
  const { rows } = await query('SELECT user_id, page, opened FROM page_use WHERE user_id = ANY($1)', [Object.values(P).map(p => p.id)]);
  assert.deepEqual(rows, [{ user_id: P.idle.id, page: 'Classes', opened: 2 }]);
});

test('the list of people leaves students out and says who has not used it', options, async () => {
  const list = (await call('boss', 'GET', '/analytics/usage/people?days=30')).body.people.filter(p => p.full_name.endsWith(tag));
  const by = Object.fromEntries(list.map(p => [p.full_name.split(' ')[0], p]));
  assert.ok(!by.kid);
  assert.equal(by.ann.uses.live_class, 1);
  assert.deepEqual(by.ann.most, ['Live Class']);
  assert.deepEqual([by.bob.uses.screen_locks, by.bob.schools], [1, [B.name]]);
  assert.deepEqual([by.idle.used, by.idle.uses], [true, {}]);
  assert.deepEqual([by.plain.used, by.plain.last_used_at], [false, null]);
});

test('a limited role only sees its own building, and no changes', options, async () => {
  const use = (await call('limited', 'GET', '/analytics/usage?days=30')).body;
  assert.equal(use.staff, 2);
  assert.deepEqual(use.schools.map(s => s.name), [A.name]);
  for (const url of ['/analytics/usage/people', `/analytics/usage/people?school=${B.id}`, '/analytics/usage/export.csv?tab=people']) {
    assert.ok(!(await call('limited', 'GET', url)).text.includes(`bob ${tag}`), url);
  }
  assert.ok((await call('limited', 'GET', '/analytics/usage/export.csv?tab=people')).text.includes(`ann ${tag}`));
  assert.equal((await call('limited', 'GET', `/analytics/usage?school=${B.id}`)).body.staff, 0);
  for (const url of ['/analytics/changes', '/analytics/changes/export.csv']) assert.equal((await call('limited', 'GET', url)).status, 403);
  assert.equal((await call('plain', 'GET', '/analytics/usage')).status, 403);
});

test('changes are recorded once, with names and without values', options, async () => {
  const made = (await call('boss', 'POST', '/groups', { name: `Chess ${tag}`, description: 'secret words' })).body;
  await call('boss', 'DELETE', `/groups/${made.id}`);
  await call('ann', 'POST', '/groups', { name: 'not allowed' });
  await new Promise(resolve => { setTimeout(resolve, 400); });
  // This one writes its own record, which must not hide the ones before.
  await call('boss', 'POST', '/custom-roles', { name: `Chess role ${tag}` });
  await new Promise(resolve => { setTimeout(resolve, WAIT_MS + 400); });
  const { rows } = await query('SELECT action, details FROM audit_log WHERE actor_id = ANY($1)', [Object.values(P).map(p => p.id)]);
  assert.equal(rows.length, 3, JSON.stringify(rows));
  assert.ok(!JSON.stringify(rows).includes('secret words'));

  const { body } = await call('boss', 'GET', '/analytics/changes?days=7');
  const mine = body.changes.filter(c => c.who === `boss ${tag}`).map(c => [c.area, c.text]);
  assert.deepEqual(mine, [
    ['Roles & Permissions', `Added the role Chess role ${tag}`],
    ['Groups', `Deleted a group: Chess ${tag}`],
    ['Groups', `Added a group: Chess ${tag}`],
  ]);
  const roles = (await call('boss', 'GET', '/analytics/changes?days=7&area=roles')).body;
  assert.ok(roles.changes.length && roles.changes.every(c => c.area === 'Roles & Permissions'));
  assert.equal((await call('boss', 'GET', `/analytics/changes?school=${A.id}`)).body.total, 0);
  assert.ok((await call('boss', 'GET', '/analytics/changes/export.csv')).text.includes(`Deleted a group: Chess ${tag}`));
});

test('the totals for Zabbix hold no names', options, async () => {
  const t = await usage.totals();
  assert.ok(t.usage_staff_24h >= 2 && t.usage_live_class_24h >= 1);
  for (const v of Object.values(t)) assert.equal(typeof v, 'number');
});
