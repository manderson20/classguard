// Several roles on one account, through the real API and database.
// Needs the migrated test database and Redis that CI provides; without
// DATABASE_URL (a plain `npm test` on a laptop) it is skipped.
const { test, before, after } = require('node:test');
const assert  = require('node:assert/strict');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

let base, server, pool, redis, jwt, config, syncRoles;
const tag = `t${Date.now()}`;
const people = {};
const roleIds = [];

const token = (p, claims = {}) => jwt.sign({ userId: p.id, email: p.email, role: p.role, ...claims }, config.jwt.secret);

async function call(who, method, path, body, claims) {
  const res = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token(people[who], claims)}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function person(name, role) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id, email, role`,
    [`${name}.${tag}@example.test`, `${name} Test`, role]
  );
  people[name] = row;
}

async function newRole(name, permissions) {
  const { status, body } = await call('boss', 'POST', '/custom-roles', { name: `${name} ${tag}` });
  assert.equal(status, 201);
  roleIds.push(body.id);
  const saved = await call('boss', 'PUT', `/custom-roles/${body.id}/permissions`, { permissions });
  assert.equal(saved.status, 200);
  return body.id;
}

const setRoles = (who, role, ...role_ids) => call('boss', 'PUT', `/users/${people[who].id}/roles`, { role, role_ids });

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  redis  = require('../src/redis');
  jwt    = require('jsonwebtoken');
  config = require('../src/config');
  ({ syncRoles } = require('../src/services/roleSync'));
  const express = require('express');
  const app = express();
  app.use(express.json());
  for (const [prefix, file] of [['auth', 'auth'], ['users', 'users'], ['custom-roles', 'customRoles'], ['groups', 'groups'],
    ['policies', 'policies'], ['classes', 'classes'], ['impersonation', 'impersonation'], ['radius', 'radius']]) {
    app.use(`/${prefix}`, require(`../src/routes/${file}`));
  }
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  await person('boss', 'superadmin');
  await person('worker', 'staff');
  await person('teacher', 'teacher');
  await person('other', 'teacher');
  await person('student', 'student');
});

after(async () => {
  if (!HAS_DB) return;
  const ids = Object.values(people).map(p => p.id);
  // Deactivated rather than deleted: the impersonation audit log is
  // append-only and keeps its reference to them.
  await pool.query('DELETE FROM classes WHERE teacher_id = ANY($1)', [ids]);
  await pool.query(`UPDATE users SET is_active = false WHERE id = ANY($1)`, [ids]);
  await pool.query('DELETE FROM custom_roles WHERE id = ANY($1)', [roleIds]);
  server.close();
});

test('extra roles add together, and removing one takes effect at once', options, async () => {
  const viewer = await newRole('Group viewer', ['groups.view']);
  const editor = await newRole('Policy editor', ['policies.edit']);

  assert.equal((await call('worker', 'GET', '/groups')).status, 403, 'staff alone get nothing');

  assert.equal((await setRoles('worker', 'staff', viewer, editor)).status, 200);
  assert.equal((await call('worker', 'GET', '/groups')).status, 200);
  assert.equal((await call('worker', 'GET', '/policies')).status, 200, 'edit brings view with it');
  assert.equal((await call('worker', 'POST', '/groups', { name: 'x' })).status, 403, 'view is not edit');
  const { body: me } = await call('worker', 'GET', '/auth/me');
  assert.deepEqual([...me.permissions].sort(), ['groups.view', 'policies.edit', 'policies.view']);

  await setRoles('worker', 'staff', viewer);
  assert.equal((await call('worker', 'GET', '/groups')).status, 200);
  assert.equal((await call('worker', 'GET', '/policies')).status, 403);
});

test('a teacher keeps the Teacher role when given an extra one', options, async () => {
  const groups = await newRole('Groups for teachers', ['groups.view']);
  await setRoles('teacher', 'teacher', groups);
  const { body: me } = await call('teacher', 'GET', '/auth/me');
  assert.ok(me.permissions.includes('my_classes.edit'));
  assert.ok(me.permissions.includes('groups.view'));
  const { rows: [row] } = await pool.query('SELECT role_source FROM users WHERE id = $1', [people.teacher.id]);
  assert.equal(row.role_source, 'auto', 'directory sync still manages the account type');
});

test('changing a role reaches the people who have it', options, async () => {
  const role = await newRole('Changing', ['groups.view']);
  await setRoles('worker', 'staff', role);
  assert.equal((await call('worker', 'GET', '/groups')).status, 200);
  await call('boss', 'PUT', `/custom-roles/${role}/permissions`, { permissions: [] });
  assert.equal((await call('worker', 'GET', '/groups')).status, 403);
  await call('boss', 'PUT', `/custom-roles/${role}/permissions`, { permissions: ['groups.view'] });
  assert.equal((await call('boss', 'DELETE', `/custom-roles/${role}`)).status, 200);
  assert.equal((await call('worker', 'GET', '/groups')).status, 403);
});

test('students get nothing, whatever is assigned or claimed', options, async () => {
  const role = await newRole('Not for students', ['groups.view']);
  await setRoles('student', 'student', role);
  assert.equal((await call('student', 'GET', '/groups')).status, 403);
  assert.equal((await call('student', 'GET', '/groups', null, { role: 'superadmin' })).status, 403, 'the stored role wins over the token');
});

test('only super admins hand out roles, and the last one stays', options, async () => {
  await setRoles('worker', 'admin');
  assert.equal((await call('worker', 'PUT', `/users/${people.worker.id}/roles`, { role: 'superadmin' })).status, 403);
  assert.equal((await call('worker', 'GET', '/custom-roles')).status, 403);
  const { rows: supers } = await pool.query(`SELECT id FROM users WHERE role = 'superadmin' AND is_active`);
  if (supers.length === 1) assert.equal((await setRoles('boss', 'admin')).status, 409);
  assert.equal((await setRoles('worker', 'staff', '00000000-0000-0000-0000-000000000000')).status, 400);
});

test('turning an account on needs its own permission, and never gives a stronger account', options, async () => {
  const turnOn = (who, target) => call(who, 'POST', `/users/${people[target].id}/turn-on`);
  const off = (...names) => pool.query('UPDATE users SET is_active = false WHERE id = ANY($1)', [names.map(n => people[n].id)]);
  const isOn = async name => (await pool.query('SELECT is_active FROM users WHERE id = $1', [people[name].id])).rows[0].is_active;
  await person('chief', 'superadmin');
  await person('leaver', 'student');
  await person('helper', 'staff');
  await pool.query('UPDATE users SET google_id = $2 WHERE id = $1', [people.leaver.id, `g-${tag}`]);
  await pool.query('UPDATE users SET google_id = $2 WHERE id = $1', [people.chief.id, `local:${tag}`]);
  await off('chief', 'leaver', 'helper', 'teacher');

  await setRoles('worker', 'staff', await newRole('Looks only', ['users.edit']));
  assert.equal((await turnOn('worker', 'leaver')).status, 403, 'editing users is not enough');
  const desk = await newRole('Front desk', ['users.view', 'turn_on_accounts.edit']);
  await setRoles('worker', 'staff', desk);
  const list = await call('worker', 'GET', `/users?off=1&search=${tag}`);
  assert.deepEqual(Object.fromEntries(list.body.users.map(u => [u.full_name, u.off_reason])),
    { 'chief Test': 'old_sync', 'leaver Test': 'google', 'helper Test': 'unknown', 'teacher Test': 'unknown' });
  assert.ok((await call('worker', 'GET', `/users?off=0&search=${tag}`)).body.users.every(u => u.off_reason === null));

  assert.equal((await turnOn('worker', 'leaver')).status, 200);
  assert.equal((await call('worker', 'GET', `/users/${people.leaver.id}`)).body.off_reason, null);
  const { rows } = await pool.query(`SELECT actor_id, details FROM audit_log WHERE action = 'account_turned_on' AND target_id = $1`, [people.leaver.id]);
  assert.deepEqual(rows, [{ actor_id: people.worker.id, details: { email: people.leaver.email, was_off_because: 'google' } }]);

  assert.equal((await turnOn('worker', 'chief')).status, 403, 'a super admin');
  assert.equal((await turnOn('worker', 'teacher')).status, 403, 'teachers have classroom tools, a front desk does not');
  await setRoles('helper', 'staff', await newRole('Extra', ['dhcp.view']));
  await off('helper');
  assert.equal((await turnOn('worker', 'helper')).status, 403, 'an extra role counts too');
  assert.deepEqual([await isOn('chief'), await isOn('teacher'), await isOn('helper')], [false, false, false]);
  await setRoles('helper', 'staff', desk);
  assert.equal((await turnOn('worker', 'helper')).status, 200, 'the same access as their own');

  assert.equal((await call('chief', 'GET', '/users')).status, 401);
  assert.equal((await turnOn('boss', 'chief')).status, 200);
  assert.equal((await call('chief', 'GET', '/users')).status, 200, 'works at once');
  assert.equal((await turnOn('boss', 'teacher')).status, 200);
  assert.equal((await call('boss', 'POST', '/users/nobody/turn-on')).status, 404);
});

test('teachers only reach their own classes', options, async () => {
  const { rows: [cls] } = await pool.query(`INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id`, [`Class ${tag}`, people.other.id]);
  assert.equal((await call('other', 'GET', `/classes/${cls.id}`)).status, 200);
  assert.ok([403, 404].includes((await call('teacher', 'GET', `/classes/${cls.id}`)).status));
});

test('viewing as a teacher cannot borrow their extra roles', options, async () => {
  const support = await newRole('Support', ['impersonate_users.edit']);
  await setRoles('worker', 'staff', support);
  assert.equal((await call('worker', 'POST', `/impersonation/${people.teacher.id}/start`)).status, 403);
  assert.equal((await call('worker', 'POST', `/impersonation/${people.other.id}/start`)).status, 200);
});

test('setup endpoints for the server itself refuse requests from the network', options, async () => {
  const direct = await fetch(`${base}/radius/freeradius-sync`);
  assert.equal(direct.status, 200);
  const proxied = await fetch(`${base}/radius/freeradius-sync`, { headers: { 'x-real-ip': '10.0.0.9' } });
  assert.equal(proxied.status, 403);
});

test('an update from before 0.25 keeps the access people had', options, async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM permission_keys_seen');
    await client.query('DELETE FROM custom_role_permissions');
    const { rows: [desk] } = await client.query(`INSERT INTO custom_roles (name) VALUES ($1) RETURNING id`, [`Desk ${tag}`]);
    await client.query(`INSERT INTO custom_role_permissions (role_id, permission_key) VALUES ($1, 'dhcp')`, [desk.id]);
    await client.query(`UPDATE users SET role = 'admin', custom_role_id = $1 WHERE id = $2`, [desk.id, people.worker.id]);

    assert.equal((await syncRoles(client)).converted, true);
    const { rows: [user] } = await client.query('SELECT role, role_source FROM users WHERE id = $1', [people.worker.id]);
    assert.deepEqual(user, { role: 'staff', role_source: 'manual' });
    const { rows } = await client.query(
      `SELECT permission_key FROM custom_role_permissions JOIN user_roles USING (role_id) WHERE user_id = $1`, [people.worker.id]);
    const keys = rows.map(r => r.permission_key);
    assert.ok(keys.includes('dhcp.delete'));
    assert.ok(!keys.includes('policies.view'));

    // Later updates: new permissions go to the built-in roles once, and an
    // admin's own choices stay as they are.
    await client.query(`DELETE FROM permission_keys_seen WHERE permission_key = 'dns_logs.view'`);
    await client.query(`DELETE FROM custom_role_permissions WHERE permission_key IN ('dns_logs.view', 'dashboard.view')`);
    assert.deepEqual((await syncRoles(client)).added, ['dns_logs.view']);
    const { rows: admin } = await client.query(
      `SELECT permission_key FROM custom_role_permissions p JOIN custom_roles r ON r.id = p.role_id
       WHERE r.base_role = 'admin' AND permission_key IN ('dns_logs.view', 'dashboard.view')`);
    assert.deepEqual(admin.map(r => r.permission_key), ['dns_logs.view']);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});
