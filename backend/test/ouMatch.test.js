// A policy for an organizational unit reaches that unit and the ones below it.
// Uses the migrated test database and Redis that CI provides.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('"Grade 1" covers what is below it, not "Grade 10"', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const resolver = require('../src/services/policyResolver');
  const tag = `ou${Date.now().toString(36)}`;
  const { rows: [policy] } = await query('INSERT INTO policies (name) VALUES ($1) RETURNING id', [tag]);
  const inside = [`/${tag}/Grade_1`, `/${tag}/Grade_1/Room 5`];
  const outside = [`/${tag}/Grade_10`, `/${tag}/Grade_10/Room 5`, `/${tag}/GradeX1`, `/${tag}`, null];
  try {
    const people = [];
    for (const [i, ou] of [...inside, ...outside].entries()) {
      people.push((await query(
        `INSERT INTO users (google_id, email, role, google_ou) VALUES ($1, $2, 'student', $3) RETURNING id, google_ou`, [`${tag}-${i}`, `${i}-${tag}@s.example`, ou])).rows[0]);
    }
    for (const target of [inside[0], `${inside[0]}/`]) {
      await query('DELETE FROM policy_assignments WHERE policy_id = $1', [policy.id]);
      await query(`INSERT INTO policy_assignments (policy_id, target_type, target_ou) VALUES ($1, 'ou', $2)`, [policy.id, target]);
      for (const p of people) {
        await resolver.invalidatePolicy(p.id);
        assert.equal((await resolver.resolvePolicy(p.id)).id === policy.id, inside.includes(p.google_ou), `${target} and ${p.google_ou}`);
      }
      assert.equal((await resolver.studentsPerPolicy())[policy.id], 2);
      assert.equal((await require('../src/services/siteAccess').reach({ target: 'policy', ids: [policy.id] })).students, 2);
    }
  } finally {
    await query('DELETE FROM users WHERE google_id LIKE $1', [`${tag}-%`]);
    await query('DELETE FROM policies WHERE id = $1', [policy.id]);
  }
});

test('nothing compares organizational units by their first letters', () => {
  const src = path.join(__dirname, '../src');
  const bad = fs.readdirSync(src, { recursive: true }).filter(f => f.endsWith('.js'))
    .filter(f => /LIKE\s+[\w.]*target_ou\s*\|\|\s*'%'/.test(fs.readFileSync(path.join(src, f), 'utf8')));
  assert.deepEqual(bad, []);
});
