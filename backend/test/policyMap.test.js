// The Policy Map: where each part of a policy comes from, and moving a block out
// of the District policy. Needs the migrated test database and Redis.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { query, pool } = require('../src/db');
const redis = require('../src/redis');
const { hostOf, map, forOu, forPolicy, forStudent, move } = require('../src/services/policyMap');
const { nearest } = require('../src/services/policyLevels');
const inheritance = require('../src/services/policyInheritance');
const { invalidateAllPolicies, resolvePolicy } = require('../src/services/policyResolver');
after(async () => { await pool.end().catch(() => {}); redis.disconnect(); });

test('a website is read from an address, and nothing else is accepted', () => {
  assert.equal(hostOf(' HTTPS://Www.Example.com:443/a?b '), 'www.example.com');
  for (const bad of ['', 'word', 'a b.com', "x'.com"]) assert.throws(() => hostOf(bad), /Enter a website/);
});

test('every level, with what it sets, what it inherits and what it can’t change', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const tag = `map${Date.now()}`, root = `/${tag}`;
  const site = name => `${name}.${tag}.example`;
  const one = async (sql, values) => (await query(sql, values)).rows[0];
  // The tests that switch it share one database, so they take turns.
  const turn = await pool.connect();
  await turn.query(`SELECT pg_advisory_lock(hashtext('test:policy_inheritance'))`);
  const saved = (await query(`SELECT key, value FROM settings WHERE key IN ('default_policy_id', 'policy_inheritance')`)).rows;
  await query(`DELETE FROM settings WHERE key IN ('default_policy_id', 'policy_inheritance')`);
  const made = {}, users = [];
  let group;
  try {
    for (const [name, safe, youtube] of [['district', true, 'moderate'], ['students', true, 'strict'], ['high', true, 'moderate'], ['club', true, 'moderate']]) {
      made[name] = (await one('INSERT INTO policies (name, safe_search, youtube_restricted) VALUES ($1, $2, $3) RETURNING id', [`${tag} ${name}`, safe, youtube])).id;
    }
    await query(`INSERT INTO settings (key, value) VALUES ('default_policy_id', $1)`, [made.district]);
    for (const ou of [`${root}/High/Grade 9`, `${root}/High/Grade 10`, root, null]) {
      users.push((await one(`INSERT INTO users (email, full_name, role, google_ou, is_active) VALUES ($1, $2, 'student', $3, true) RETURNING id`,
        [`${users.length}@${tag}.example`, `${tag} ${users.length}`, ou])).id);
    }
    group = (await one('INSERT INTO groups (name) VALUES ($1) RETURNING id', [`${tag} group`])).id;
    await query('INSERT INTO group_members (group_id, user_id) VALUES ($1, $2), ($1, $3)', [group, users[0], users[1]]);
    await query(`INSERT INTO policy_assignments (policy_id, target_type, target_ou) VALUES ($1, 'ou', $3), ($2, 'ou', $4)`, [made.students, made.high, root, `${root}/High/`]);
    await query(`INSERT INTO policy_assignments (policy_id, target_type, target_id) VALUES ($1, 'group', $2)`, [made.club, group]);
    const rule = (policy, host, type) => query('INSERT INTO policy_domain_rules (policy_id, domain, rule_type) VALUES ($1, $2, $3)', [made[policy], host, type]);
    await rule('district', site('banned'), 'deny');
    await rule('students', site('chat'), 'deny');
    await rule('high', site('chat'), 'allow');
    await rule('high', site('banned'), 'allow');
    await rule('club', site('chat'), 'deny');
    await query(`INSERT INTO policy_category_rules (policy_id, category_id, action)
      SELECT x.p::uuid, c.id, x.a FROM (VALUES ($1, 'gaming', 'block'), ($2, 'gaming', 'allow'), ($3, 'dating', 'block')) AS x(p, slug, a) JOIN website_categories c ON c.slug = x.slug`,
    [made.students, made.high, made.district]);

    for (const on of [false, true]) { // off shows what switching it on gives
      if (on) await inheritance.turn(true, null);
      const m = await map({ names: true });
      assert.equal(m.on, on);
      assert.equal(m.district.id, made.district);
      const node = path => m.ous.find(o => o.path === root + path);
      assert.deepEqual(['', '/High', '/High/Grade 9'].map(p => [node(p).students, node(p).depth, node(p).policies.map(x => x.name)]),
        [[3, 0, [`${tag} students`]], [2, 1, [`${tag} high`]], [1, 2, []]]);
      assert.ok(m.ous.indexOf(node('/High/Grade 9')) < m.ous.indexOf(node('/High/Grade 10')));
      assert.deepEqual([node('/High').policies[0].allows, node('/High').policies[0].settings], [3, 1]); // YouTube is the only setting that differs
      assert.ok(m.uncovered.students.some(s => s.id === users[3]) && !m.uncovered.students.some(s => s.id === users[0]));
      assert.ok(m.groups.some(g => g.id === group && g.students === 2 && g.policy.id === made.club));
      assert.deepEqual((await map()).uncovered.students, []);

      const high = await forPolicy(made.high);
      assert.deepEqual(high.levels.map(l => l.name), ['district', 'students', 'high'].map(n => `${tag} ${n}`));
      assert.deepEqual([high.start, high.students], [2, 2]);
      const youtube = high.settings.find(s => s.name === 'youtube_restricted');
      assert.deepEqual([youtube.from, youtube.shown, youtube.above.shown, youtube.looser], [2, 'Moderate', 'Strict', true]);
      assert.deepEqual([high.settings.find(s => s.name === 'safe_search').from, high.settings.find(s => s.name === 'safe_search').looser], [0, false]);
      const category = slug => high.categories.find(c => c.slug === slug);
      assert.deepEqual([category('gaming').blocked, category('gaming').from, category('gaming').above], [false, 2, { blocked: true, from: 1 }]);
      assert.deepEqual([category('dating').blocked, category('dating').final], [true, true]);
      const chat = high.sites.find(s => s.host === site('chat'));
      assert.deepEqual([chat.allow, chat.from, chat.above], [true, 2, { allow: false, from: 1 }]);
      assert.deepEqual(high.closed, [{ host: site('banned'), reason: 'deny_list' }]);

      // A group's students share the OU above both their grades.
      assert.deepEqual((await forPolicy(made.club)).levels.map(l => l.name), ['district', 'students', 'high', 'club'].map(n => `${tag} ${n}`));
      const grade = await forOu(`${root}/High/Grade 9`);
      assert.deepEqual([grade.start, grade.levels.length], [null, 3]);

      const check = await forStudent(users[0], 'on_campus', `https://${site('chat')}/room`);
      assert.deepEqual(check.site.levels.map(l => l.rule), [null, 'deny', 'allow', 'deny']);
      assert.deepEqual([check.site.blocked, check.site.decides], [true, 3]);
      assert.deepEqual([(await forStudent(users[0], null, site('banned'))).site.decides, (await forStudent(users[0], null, site('other'))).site.decides], [0, null]);
      assert.equal((await nearest([users[0]]))[users[0]].name, `${tag} club`);
    }

    // Once moved down, the lower level's allow counts.
    await assert.rejects(move({ kind: 'site', value: site('chat'), policy_id: made.students }, null), /no block of its own/);
    await assert.rejects(move({ kind: 'site', value: site('banned'), policy_id: made.district }, null), /below the District/);
    await move({ kind: 'site', value: site('banned'), policy_id: made.students }, null);
    await move({ kind: 'category', value: 'dating', policy_id: made.students }, null);
    const now = await resolvePolicy(users[0]);
    assert.ok(now.resolvedAllowDomains.includes(site('banned')) && !now.final.categories.includes('dating') && now.blockedCategories.includes('dating'));
    assert.ok((await resolvePolicy(users[2])).resolvedDenyDomains.includes(site('banned')));
  } finally {
    await query('DELETE FROM users WHERE id = ANY($1)', [users]);
    if (group) await query('DELETE FROM groups WHERE id = $1', [group]);
    await query(`DELETE FROM settings WHERE key IN ('default_policy_id', 'policy_inheritance')`);
    for (const s of saved) await query('INSERT INTO settings (key, value) VALUES ($1, $2)', [s.key, s.value]);
    await query('DELETE FROM policies WHERE id = ANY($1)', [Object.values(made)]);
    await invalidateAllPolicies();
    await turn.query('SELECT pg_advisory_unlock_all()');
    turn.release();
  }
});
