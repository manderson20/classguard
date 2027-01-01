// Networks, the District Allow List and Google bookmarks as part of the policies.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { query, pool } = require('../src/db');
const redis = require('../src/redis');
const { merge, settle, withBookmarks, SETTINGS } = require('../src/services/policyLevels');
const { opens } = require('../src/services/bookmarks');
const { siteRule } = require('../src/services/siteRules');
const { networkReason, chromeReason, mayOpen } = require('../src/services/passiveMode');
const { resolvePolicy, resolveNetworkPolicy, subnetPolicies, invalidateAllPolicies } = require('../src/services/policyResolver');
const { preview } = require('../src/services/policyInheritance');
const { map, forNetwork, forPolicy, forOu, forStudent } = require('../src/services/policyMap');
after(async () => { await pool.end().catch(() => {}); redis.disconnect(); });

test('a bookmark to a home page opens the website, any other address only that page', () => {
  assert.deepEqual(opens('https://www.Example.org/'), { site: 'example.org' });
  assert.deepEqual(opens('https://docs.example.org/a/b/#x'), { page: '||docs.example.org/a/b' });
  assert.deepEqual(opens('https://www.youtube.com/watch?v=abc'), { page: '||youtube.com/watch?v=abc' });
  assert.deepEqual(opens('https://example.org/find?q=a*b'), { page: '||example.org/find?q=a' });
  for (const other of ['chrome://settings', 'nothing', 'mailto:a@example.org']) assert.equal(opens(other), null, other);
});

const ALL = Object.keys(SETTINGS);
const make = given => new Map(Object.entries(given).map(([id, { allow = [], deny = [], block = [], lists = [], ...rest }]) => [id, {
  id, name: id, mode: 'standard', default_action: 'allow', allow_bookmarks: false, youtube_categories: {}, inherits: ALL, pages: new Map(),
  sites: new Map([...allow.map(h => [h, true]), ...deny.map(h => [h, false])]), categories: new Map(block.map(c => [c, false])), lists, videos: new Map(), ...rest }]));
const lookup = { isBlocklisted: async (host, ids) => (ids || []).includes('list') && host === 'listed.com', category: async host => ({ 'games.com': 'games', 'bad.com': 'adult' })[host] || null, chromeSites: async () => new Set() };

test('bookmarks open what a normal policy blocks, but no District block, and a closer level can block them', async () => {
  const on = { allow_bookmarks: true, inherits: ALL.filter(n => n !== 'managed_bookmarks') };
  const bookmarks = new Map([['/S/High', { sites: ['games.com', 'chat.com', 'bad.com', 'final.com', 'plain.com', 'late.com'], pages: ['||video.com/watch?v=1', '||plain.com/a', '||bad.com/a', '||listed.com/x'] }]]);
  const rules = async (student) => {
    const rows = [['district', 'D', null], ['ou', 'S', '/S'], ['ou', 'G', '/S/High/Grade 9']].map(([kind, policy_id, target]) => ({ kind, policy_id, target, tie: null, marks: '/S/High' }));
    return settle(merge(withBookmarks(rows), { bookmarks, always: ['adult'], global: [],
      policies: make({ D: { deny: ['final.com'] }, S: { ...on, deny: ['chat.com', 'video.com', 'sub.chat.com'], block: ['games'], lists: ['list'] }, G: { deny: ['late.com'], ...student } }) }), lookup);
  };
  const p = await rules({});
  const blocked = async (url, policy = p) => !!await chromeReason(url, new URL(url).hostname, policy, [], lookup);
  for (const [url, expected] of [['https://games.com/', false], ['https://chat.com/', false], ['https://sub.chat.com/', true], ['https://bad.com/', true], ['https://bad.com/a', true],
    ['https://final.com/', true], ['https://late.com/', true], ['https://video.com/', true], ['https://video.com/watch?v=1', false], ['https://video.com/watch?v=2', true], ['https://listed.com/x', false], ['https://listed.com/', true]]) {
    assert.equal(await blocked(url), expected, url);
  }
  assert.ok(!p.resolvedUrlRules.some(r => r.pattern === '||plain.com/a'), 'a page that opens anyway needs no rule');
  assert.equal(p.levels[p.from.sites['games.com']].name, 'S');
  // Switched off lower down, they open nothing.
  const off = await rules({ inherits: on.inherits });
  assert.equal(await blocked('https://games.com/', off), true);
});

test('networks inherit from the District policy, and subnets from every network', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const turn = await pool.connect();
  await turn.query(`SELECT pg_advisory_lock(hashtext('test:policy_inheritance'))`);
  const tag = `n${Date.now().toString(36)}`, site = name => `${name}.${tag}.example`;
  const one = async (sql, values) => (await query(sql, values)).rows[0];
  const saved = (await query(`SELECT key, value FROM settings WHERE key IN ('default_policy_id', 'policy_inheritance')`)).rows;
  const network = (await query('SELECT id FROM policies WHERE is_network_policy')).rows.map(r => r.id);
  const made = {};
  let user;
  try {
    await query(`DELETE FROM settings WHERE key IN ('default_policy_id', 'policy_inheritance')`);
    await query('UPDATE policies SET is_network_policy = false');
    for (const name of ['district', 'school', 'staff', 'office', 'students']) {
      made[name] = (await one(`INSERT INTO policies (name, is_network_policy, inherits) VALUES ($1, $2, $3) RETURNING id`, [`${tag} ${name}`, name === 'school', ALL])).id;
    }
    await query(`INSERT INTO settings (key, value) VALUES ('default_policy_id', $1), ('policy_inheritance', 'on')`, [made.district]);
    for (const [name, subnet] of [['staff', '10.91.0.0/16'], ['office', '10.91.7.0/24']]) await query(`INSERT INTO policy_assignments (policy_id, target_type, target_subnet) VALUES ($1, 'subnet', $2)`, [made[name], subnet]);
    await query(`INSERT INTO policy_assignments (policy_id, target_type, target_ou) VALUES ($1, 'ou', $2)`, [made.students, `/${tag}`]);
    user = (await one(`INSERT INTO users (email, role, google_ou, is_active) VALUES ($1, 'student', $2, true) RETURNING id`, [`${tag}@example.org`, `/${tag}/High`])).id;
    const rule = (policy, name, type) => query('INSERT INTO policy_domain_rules (policy_id, domain, rule_type) VALUES ($1, $2, $3)', [made[policy], site(name), type]);
    await rule('district', 'never', 'deny');
    await rule('school', 'chat', 'deny');
    await rule('staff', 'chat', 'allow');
    await rule('staff', 'never', 'allow');
    await rule('office', 'news', 'deny');
    await rule('students', 'marked', 'deny');
    await query('UPDATE policies SET allow_bookmarks = true, inherits = array_remove(inherits, $2) WHERE id = $1', [made.students, 'managed_bookmarks']);
    await query('INSERT INTO managed_bookmarks (ou, sites) VALUES ($1, $2)', [`/${tag}/High`, JSON.stringify([{ domain: site('marked'), urls: [`https://${site('marked')}/`] }])]);
    await invalidateAllPolicies();

    const blocks = async (address) => {
      const policy = await resolveNetworkPolicy(address);
      const is = {};
      for (const name of ['never', 'chat', 'news']) is[name] = !!await networkReason(site(name), policy, [], lookup);
      return is;
    };
    assert.deepEqual(await blocks(null), { never: true, chat: true, news: false });
    assert.deepEqual(await blocks('10.90.0.4'), { never: true, chat: true, news: false });
    assert.deepEqual(await blocks('::ffff:10.91.1.4'), { never: true, chat: false, news: false });
    assert.deepEqual(await blocks('10.91.7.4'), { never: true, chat: false, news: true });
    const sent = (await subnetPolicies()).find(s => s.subnet === '10.91.7.0/24').policy;
    assert.deepEqual([siteRule(site('chat'), sent), siteRule(site('news'), sent), sent.final.deny.includes(site('never'))], ['allow', 'deny', true]);

    const shown = await map();
    assert.deepEqual([shown.network.policy.name, shown.subnets.filter(s => s.subnet.startsWith('10.91.')).map(s => [s.subnet, s.depth, s.policies[0].name])],
      [`${tag} school`, [['10.91.0.0/16', 0, `${tag} staff`], ['10.91.7.0/24', 1, `${tag} office`]]]);
    const check = await forNetwork('10.91.7.9', site('chat'));
    assert.deepEqual([check.levels.map(l => l.kind), check.site.blocked, check.site.decides], [['district', 'network', 'subnet', 'subnet'], false, 2]);
    await assert.rejects(forNetwork('school'), /Enter an address/);
    assert.deepEqual((await forPolicy(made.office)).levels.map(l => l.name), ['district', 'school', 'staff', 'office'].map(n => `${tag} ${n}`));
    assert.equal((await forPolicy(made.school)).levels.length, 2);
    const { networks } = await preview();
    assert.deepEqual(networks.map(n => n.subnet).filter(s => !s || s.startsWith('10.91.')), [null, '10.91.0.0/16', '10.91.7.0/24']);
    // Students follow their network's policy too, which they don't without inheritance.
    const atStaff = networks.find(n => n.subnet === '10.91.0.0/16');
    assert.deepEqual(atStaff.students.sites_opened.list.map(s => s.host), [site('chat')]);
    const elsewhere = async name => (await forStudent(user, 'on_campus', site(name))).site;
    const [chat, news] = [await elsewhere('chat'), await elsewhere('news')];
    assert.deepEqual([chat.on_network, chat.other_networks.filter(n => n.subnet.startsWith('10.91.'))], ['deny_list', [{ subnet: '10.91.0.0/16', reason: null }, { subnet: '10.91.7.0/24', reason: null }]]);
    assert.deepEqual([news.on_network, news.other_networks.filter(n => n.subnet.startsWith('10.91.'))], [null, [{ subnet: '10.91.7.0/24', reason: 'deny_list' }]]);

    // Bookmarks, through the database
    assert.equal((await mayOpen(user, `https://${site('marked')}/`, '10.90.0.4')).blocked, false);
    assert.deepEqual((await forOu(`/${tag}/High`)).bookmarks, { unit: `/${tag}/High`, total: 1, list: [site('marked')] });
    assert.equal((await forOu(`/${tag}`)).bookmarks.total, 0);

    // The District Allow List opens in a limited class only where marked.
    await query(`INSERT INTO allowlist_overrides (domain, in_lessons) VALUES ($1, true), ($2, false)`, [site('tool'), site('open')]);
    await invalidateAllPolicies();
    const teacher = (await one(`INSERT INTO users (email, role) VALUES ($1, 'teacher') RETURNING id`, [`t${tag}@example.org`])).id;
    const { id: klass } = await one('INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [tag, teacher]);
    await query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [klass, user]);
    await query(`INSERT INTO lesson_sessions (class_id, teacher_id, is_active, restriction_mode, allowed_domains) VALUES ($1, $2, true, 'focus', $3)`, [klass, teacher, JSON.stringify([site('lesson')])]);
    await invalidateAllPolicies();
    const lesson = await resolvePolicy(user);
    assert.deepEqual(['tool', 'open', 'lesson', 'marked'].map(n => lesson.resolvedAllowDomains.includes(site(n))), [true, false, true, false]);
    // The Penalty Box opens only its own websites; DNS adds the marked ones itself.
    await query('INSERT INTO penalty_box (student_id, allowed_domains) VALUES ($1, $2)', [user, JSON.stringify([site('own')])]);
    await redis.set('classguard:district-allow-list', '[]');
    await invalidateAllPolicies();
    const boxed = await resolvePolicy(user);
    assert.deepEqual([boxed.mode, boxed.resolvedAllowDomains], ['penalty_box', [site('own')]]);
    assert.equal(await redis.get('classguard:district-allow-list'), null);
    await query('DELETE FROM penalty_box WHERE student_id = $1', [user]);
    await query('DELETE FROM lesson_sessions WHERE class_id = $1', [klass]);
    await query('DELETE FROM classes WHERE id = $1', [klass]);
    await query('DELETE FROM users WHERE id = $1', [teacher]);
  } finally {
    await query('DELETE FROM allowlist_overrides WHERE domain LIKE $1', [`%.${tag}.example`]);
    await query('DELETE FROM managed_bookmarks WHERE ou LIKE $1', [`/${tag}%`]);
    if (user) await query('DELETE FROM users WHERE id = $1', [user]);
    await query(`DELETE FROM settings WHERE key IN ('default_policy_id', 'policy_inheritance')`);
    for (const s of saved) await query('INSERT INTO settings (key, value) VALUES ($1, $2)', [s.key, s.value]);
    await query('DELETE FROM policies WHERE id = ANY($1)', [Object.values(made)]);
    await query('UPDATE policies SET is_network_policy = true WHERE id = ANY($1)', [network]);
    await invalidateAllPolicies();
    await turn.query('SELECT pg_advisory_unlock_all()');
    turn.release();
  }
});
