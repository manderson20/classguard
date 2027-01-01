// Limiting Google accounts by policy: the domain list, and (with the test
// database CI provides) the API and what a student's device receives.
const { test, before, after } = require('node:test');
const assert  = require('node:assert/strict');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

const { parseAccountDomains, accountDomainsFor } = require('../src/services/googleAccounts');

test('domains are cleaned up, and personal or broken ones refused', () => {
  assert.deepEqual(parseAccountDomains([' @School.example ', 'school.example', '']).domains, ['school.example']);
  for (const bad of [['gmail.com'], ['a b.example'], ['school'], ['x.example,evil.example'], ['x.example\r\nX: y'], 'school.example']) {
    assert.ok(parseAccountDomains(bad).error, JSON.stringify(bad));
  }
});

test("a student's own school domain is always included, a personal one never", () => {
  assert.deepEqual(accountDomainsFor(['a.example'], 'kid@B.example'), ['a.example', 'b.example']);
  assert.deepEqual(accountDomainsFor(['a.example'], 'kid@gmail.com'), ['a.example']);
  assert.deepEqual(accountDomainsFor(['a.example'], null), ['a.example']);
});

let base, server, pool, token, policy, student;
const tag = `t${Date.now()}`;

async function call(who, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token(who)}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const person = async (name, role) => (await pool.query(
  'INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id, email, role',
  [`${name}@${tag}.example`, name, role])).rows[0];

let boss, teacher;
before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  const jwt    = require('jsonwebtoken');
  const config = require('../src/config');
  token = p => jwt.sign({ userId: p.id, email: p.email, role: p.role }, config.jwt.secret);
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/users', require('../src/routes/users'));
  app.use('/policies', require('../src/routes/policies'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  boss    = await person('boss', 'superadmin');
  teacher = await person('teacher', 'teacher');
  student = await person('kid', 'student');
  policy  = (await call(boss, 'POST', '/policies', { name: tag })).body;
  await pool.query(
    `INSERT INTO policy_assignments (policy_id, target_type, target_id) VALUES ($1, 'student', $2)`, [policy.id, student.id]);
});

after(async () => {
  if (!HAS_DB) return;
  await pool.query('DELETE FROM policies WHERE name LIKE $1', [`${tag}%`]);
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%@${tag}.example`]);
  server.close();
});

test('turning the limit on needs a domain, and reaches the student', options, async () => {
  const device = async () => (await call(student, 'GET', '/users/me/effective-policy')).body.googleAccountDomains;
  assert.equal(await device(), undefined);

  assert.equal((await call(boss, 'PATCH', `/policies/${policy.id}`, { limit_google_accounts: true })).status, 400);
  assert.equal((await call(boss, 'PATCH', `/policies/${policy.id}`, { google_account_domains: ['gmail.com'] })).status, 400);

  const on = await call(boss, 'PATCH', `/policies/${policy.id}`, { limit_google_accounts: true, google_account_domains: ['@Pupils.example'] });
  assert.equal(on.status, 200);
  assert.deepEqual(on.body.google_account_domains, ['pupils.example']);
  assert.deepEqual(await device(), ['pupils.example', `${tag}.example`]);

  assert.equal((await call(boss, 'PATCH', `/policies/${policy.id}`, { limit_google_accounts: true, google_account_domains: [] })).status, 400);
  assert.equal((await call(boss, 'PATCH', `/policies/${policy.id}`, { google_account_domains: [] })).status, 400);

  await pool.query(`UPDATE policies SET default_action = 'block', block_direct_ip = true, youtube_categories = '{"mode":"allow"}' WHERE id = $1`, [policy.id]);
  await pool.query(`INSERT INTO policy_url_rules (policy_id, pattern, rule_type) VALUES ($1, '||a.example/x', 'deny')`, [policy.id]);
  const copy = (await call(boss, 'POST', `/policies/${policy.id}/clone`)).body;
  assert.deepEqual([copy.default_action, copy.block_direct_ip, copy.youtube_categories, copy.is_default], ['block', true, { mode: 'allow' }, false]);
  const { rows: pages } = await pool.query('SELECT pattern FROM policy_url_rules WHERE policy_id = $1', [copy.id]);
  assert.deepEqual(pages, [{ pattern: '||a.example/x' }]);
  assert.equal(copy.limit_google_accounts, true);
  assert.deepEqual(copy.google_account_domains, ['pupils.example']);

  // Off keeps the list for next time but stops sending it.
  assert.equal((await call(boss, 'PATCH', `/policies/${policy.id}`, { limit_google_accounts: false })).status, 200);
  assert.equal(await device(), undefined);
});

test('suggested domains come from the people here, for people who can see policies', options, async () => {
  const { body } = await call(boss, 'GET', '/policies/google-domains');
  assert.deepEqual(body.find(d => d.domain === `${tag}.example`), { domain: `${tag}.example`, students: 1 });
  assert.equal((await call(teacher, 'GET', '/policies/google-domains')).status, 403);
});
