// "Block by default" policies. Needs the migrated test database and Redis.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { query, pool } = require('../src/db');
const { resolvePolicy, invalidatePolicy, studentsPerPolicy } = require('../src/services/policyResolver');
after(async () => { await pool.end().catch(() => {}); require('../src/redis').disconnect(); });

test('a policy that blocks by default keeps open what the school always allows, and Google sign-in', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const tag = `a${Date.now().toString(36)}`;
  const { rows: [{ id: user }] } = await query(`INSERT INTO users (email, role) VALUES ($1, 'student') RETURNING id`, [`${tag}@example.org`]);
  const { rows: [{ id: policy }] } = await query('INSERT INTO policies (name) VALUES ($1) RETURNING id', [tag]);
  try {
    await query(`INSERT INTO policy_assignments (policy_id, target_type, target_id) VALUES ($1, 'student', $2)`, [policy, user]);
    await query(`INSERT INTO policy_domain_rules (policy_id, domain, rule_type) VALUES ($1, 'ok.example', 'allow')`, [policy]);
    await query('INSERT INTO allowlist_overrides (domain) VALUES ($1)', [`${tag}.example`]);
    assert.deepEqual((await resolvePolicy(user)).resolvedAllowDomains, ['ok.example']);
    await query(`UPDATE policies SET default_action = 'block' WHERE id = $1`, [policy]);
    await invalidatePolicy(user);
    const allowed = (await resolvePolicy(user)).resolvedAllowDomains;
    assert.equal((await studentsPerPolicy())[policy], 1);
    for (const site of ['ok.example', 'accounts.google.com', `${tag}.example`]) assert.ok(allowed.includes(site), site);
  } finally {
    await invalidatePolicy(user);
    await query('DELETE FROM allowlist_overrides WHERE domain = $1', [`${tag}.example`]);
    await query('DELETE FROM users WHERE id = $1', [user]);
    await query('DELETE FROM policies WHERE id = $1', [policy]);
  }
});
