// Policies for at school and at home, and the lists Chrome asks about. Needs the
// migrated test database and Redis.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');

test('the place and the downloaded lists decide what a student can open', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const { locationOf } = require('../src/services/studentLocation');
  const { mayOpen } = require('../src/services/passiveMode');
  const { studentsPerPolicy } = require('../src/services/policyResolver');
  const tag = `l${Date.now().toString(36)}`;
  const SCHOOL = '203.0.113.9';
  const HOME = '198.51.100.7';
  const games = `${tag}-games.example`;
  const { rows: [{ id: user }] } = await query(`INSERT INTO users (email, role, google_ou) VALUES ($1, 'student', $2) RETURNING id`, [`${tag}@example.org`, `/${tag}`]);
  const policy = async (name) => (await query('INSERT INTO policies (name) VALUES ($1) RETURNING id', [`${tag} ${name}`])).rows[0].id;
  const school = await policy('school');
  const home = await policy('home');
  const { rows: [category] } = await query(`SELECT id, slug FROM website_categories WHERE NOT is_blocked_default ORDER BY slug LIMIT 1`);
  await query('INSERT INTO policy_category_rules (policy_id, category_id, action) VALUES ($1, $2, $3)', [school, category.id, 'block']);
  for (const [id, location] of [[school, 'on_campus'], [home, 'off_campus']]) {
    await query(`INSERT INTO policy_assignments (policy_id, target_type, target_ou, location) VALUES ($1, 'ou', $2, $3)`, [id, `/${tag}`, location]);
  }
  await query(`INSERT INTO ipam_subnets (subnet, name) VALUES ('203.0.113.0/24', $1)`, [tag]);
  await redis.hset('classguard:domain:category', games, category.slug);
  await redis.sadd('classguard:blocklist', `${tag}-listed.example`);
  try {
    assert.equal(await locationOf(`::ffff:${SCHOOL}`), 'on_campus');
    assert.equal(await locationOf(HOME), 'off_campus');
    assert.equal(await locationOf('2001:db8::1'), 'off_campus');
    assert.equal(await locationOf(undefined), 'any');
    assert.deepEqual(await mayOpen(user, `https://www.${games}/x`, SCHOOL), { blocked: true, seconds: 0 });
    assert.equal((await mayOpen(user, `https://www.${games}/x`, HOME)).blocked, false);
    assert.equal((await mayOpen(user, `https://${tag}-listed.example/`, HOME)).blocked, true);
    const counts = await studentsPerPolicy();
    assert.deepEqual([counts[school], counts[home]], [1, 1]);
  } finally {
    await redis.hdel('classguard:domain:category', games);
    await redis.srem('classguard:blocklist', `${tag}-listed.example`);
    await query('DELETE FROM ipam_subnets WHERE name = $1', [tag]);
    await query('DELETE FROM users WHERE id = $1', [user]);
    await query('DELETE FROM policies WHERE id = ANY($1)', [[school, home]]);
  }
});
