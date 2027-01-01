// Policies that inherit by level. The first part needs no database, the rest the
// migrated test database and Redis.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { query, pool } = require('../src/db');
const redis = require('../src/redis');
const { merge, SETTINGS } = require('../src/services/policyLevels');
const { siteRule } = require('../src/services/siteRules');
const { resolvePolicy, invalidateAllPolicies, resolveNetworkPolicy, studentsPerPolicy } = require('../src/services/policyResolver');
const { wouldBlock, mayOpen } = require('../src/services/passiveMode');
const { blockReason } = require('../src/services/macSiteFilter');
const { getCategoryForDomain, isBlocklisted } = require('../src/services/categoryLookup');
const inheritance = require('../src/services/policyInheritance');
const siteAccess = require('../src/services/siteAccess');
after(async () => { await pool.end().catch(() => {}); redis.disconnect(); });

const ALL = Object.keys(SETTINGS);
function policies(given) {
  return new Map(Object.entries(given).map(([id, { allow = [], deny = [], block = [], lift = [], lists = [], pages = {}, ...rest }]) => [id, {
    id, name: id, mode: 'standard', default_action: 'allow', safe_search: true, youtube_restricted: 'moderate', youtube_categories: {}, block_direct_ip: false,
    inherits: ALL, sites: new Map([...allow.map(h => [h, true]), ...deny.map(h => [h, false])]), pages: new Map(Object.entries(pages)),
    categories: new Map([...block.map(c => [c, false]), ...lift.map(c => [c, true])]), lists, videos: new Map(), ...rest,
  }]));
}
const KINDS = { D: 'district', S: 'ou', H: 'ou', G: 'group', G2: 'group', P: 'student' };
const levels = (...ids) => ids.map(id => ({ kind: KINDS[id], policy_id: id, target: id, tie: KINDS[id] === 'group' ? 1 : null }));
const merged = (given, { always = [], global = [] } = {}) => merge(levels(...Object.keys(given)), { policies: policies(given), always, global });

test('the plan: district blocks are final, and the closest level wins otherwise', () => {
  let p = merged({ D: { block: ['gambling'] }, S: {}, H: { lift: ['gambling'] } });
  assert.deepEqual(p.blockedCategories, ['gambling']);
  p = merged({ D: {}, S: { block: ['games'] }, H: { lift: ['games'] } });
  assert.deepEqual(p.blockedCategories, []);
  p = merged({ D: {}, S: { deny: ['reddit.com'] }, H: {} });
  assert.equal(siteRule('www.reddit.com', p), 'deny');
  p = merged({ D: {}, S: { deny: ['reddit.com'] }, H: { allow: ['reddit.com'] } });
  assert.equal(siteRule('reddit.com', p), 'allow');
  p = merged({ D: { deny: ['reddit.com'] }, S: {}, P: { allow: ['reddit.com', 'old.reddit.com'] } });
  for (const h of ['reddit.com', 'old.reddit.com']) assert.equal(siteRule(h, p), 'deny', h);
  // Always-blocked categories can only be lifted by the District policy.
  assert.deepEqual(merged({ D: {}, S: { lift: ['adult'] } }, { always: ['adult'] }).blockedCategories, ['adult']);
  assert.deepEqual(merged({ D: { lift: ['adult'] }, S: {} }, { always: ['adult'] }).blockedCategories, []);
});

test('the most exact address wins at one level, and a lower level covers the exceptions above it', () => {
  let p = merged({ D: { allow: ['google.com'], deny: ['sites.google.com'] }, S: { allow: ['a.sites.google.com', 'google.com'] } });
  assert.equal(siteRule('docs.google.com', p), 'allow');
  for (const h of ['sites.google.com', 'a.sites.google.com']) assert.equal(siteRule(h, p), 'deny', h);
  p = merged({ D: {}, S: { allow: ['a.site.com'] }, H: { deny: ['site.com'] } });
  assert.equal(siteRule('a.site.com', p), 'deny');
  p = merged({ D: {}, S: {}, H: { deny: ['khan.org'] } }, { global: ['khan.org'] });
  assert.equal(siteRule('khan.org', p), 'deny'); // the Global Allowlist is an allow of the District policy
});

test('settings come from above until they are set, lists add up, and equal groups take the stricter', () => {
  const set = (...names) => ({ inherits: ALL.filter(n => !names.includes(n)) });
  let p = merged({ D: { lists: ['a'] }, S: { ...set('safe_search'), safe_search: false, lists: ['b'] }, H: { lists: ['a'] } });
  assert.equal(p.safe_search, false);
  assert.equal(p.levels[p.from.settings.safe_search].name, 'S');
  assert.deepEqual([p.blocklistIds, p.final.blocklists], [['a', 'b'], ['a']]);
  p = merged({ D: {}, G: { ...set('safe_search', 'youtube_restricted'), safe_search: false, youtube_restricted: 'strict', allow: ['x.com'] },
    G2: { ...set('safe_search', 'youtube_restricted'), youtube_restricted: 'off', deny: ['x.com'] } });
  assert.deepEqual([p.safe_search, p.youtube_restricted, siteRule('x.com', p)], [true, 'strict', 'deny']);
});

test('a level without filtering opens what other levels block, but not the district', () => {
  const p = merged({ D: { deny: ['bad.com'], block: ['gambling'], lists: ['a'] }, S: { deny: ['x.com'], block: ['games'], lists: ['b'] },
    H: { mode: 'open', inherits: ALL.filter(n => n !== 'mode') } });
  assert.deepEqual([p.mode, p.resolvedDenyDomains, p.blockedCategories, p.blocklistIds], ['standard', ['bad.com'], ['gambling'], ['a']]);
  assert.equal(merged({ D: { mode: 'open', deny: ['bad.com'] } }).mode, 'open');
});

// What a page address rule decides: the highest number, as in Chrome.
const pageRule = (path, p) => p.resolvedUrlRules.filter(r => path.startsWith(r.pattern.slice(2))).sort((x, y) => y.priority - x.priority)[0]?.rule_type || null;

test('page addresses: the closest level wins, except over what the district blocks', () => {
  let p = merged({ D: { pages: { '||a.com/x': false, '||a.com/x/ok': true } }, S: { pages: { '||a.com/x': true, '||b.com/': false, '||b.com/x': true } } });
  for (const [path, rule] of [['a.com/x/1', 'deny'], ['a.com/x/ok', 'allow'], ['b.com/1', 'deny'], ['b.com/x', 'allow']]) assert.equal(pageRule(path, p), rule, path);
  p = merged({ D: { pages: { '||a.com/': true } }, S: { pages: { '||b.com/': true } }, H: { pages: { '||a.com/x': false, '||b.com/x': false } }, P: { pages: { '||b.com/x/y': true } } });
  for (const [path, rule] of [['a.com/', 'allow'], ['a.com/x', 'deny'], ['b.com/', 'allow'], ['b.com/x', 'deny'], ['b.com/x/y', 'allow']]) assert.equal(pageRule(path, p), rule, path);
  // A lower level can close an exception to a district block, and a closer one can open it again.
  p = merged({ D: { pages: { '||a.com/': false, '||a.com/x': true } }, S: { pages: { '||a.com/x/1': false } } });
  assert.deepEqual(['a.com/', 'a.com/x', 'a.com/x/1'].map(path => pageRule(path, p)), ['deny', 'allow', 'deny']);
});

test('a lower level keeps the exceptions of the District policy, unless it blocks them', () => {
  const D = { allow: ['help.site.com'], deny: ['site.com'] };
  const rules = (...given) => ['site.com', 'help.site.com', 'a.help.site.com'].map(h => siteRule(h, merged(Object.fromEntries([D, ...given].map((g, i) => ['DSHP'[i], g])))));
  assert.deepEqual(rules({ allow: ['site.com'] }), ['deny', 'allow', 'allow']);
  assert.deepEqual(rules({ deny: ['site.com'] }), ['deny', 'deny', 'deny']);
  assert.deepEqual(rules({ deny: ['site.com'] }, { allow: ['site.com'] }), ['deny', 'allow', 'allow']);
  assert.deepEqual(rules({ deny: ['site.com'] }, { mode: 'open', inherits: ALL.filter(n => n !== 'mode') }, {}), ['deny', 'allow', 'allow']);
  // A category or blocklist of the district: final.allow says what it doesn't close.
  let p = merged({ D: { allow: ['kids.site.com'] }, S: { allow: ['site.com'] } }, { always: ['adult'], global: ['ok.site.com'] });
  assert.deepEqual([p.final.allow, siteRule('kids.site.com', p), siteRule('ok.site.com', p)], [['kids.site.com', 'ok.site.com'], 'allow', 'allow']);
  p = merged({ D: { deny: ['site.com'] }, S: {} }, { global: ['ok.site.com'] });
  assert.deepEqual([siteRule('ok.site.com', p), siteRule('site.com', p)], ['allow', 'deny']);
});

test('without filtering at the top, a lower level that inherits that blocks nothing', () => {
  const p = merged({ D: { mode: 'open' }, S: { deny: ['x.com'], pages: { '||x.com/a': false, '||x.com/b': true } } });
  assert.deepEqual([p.mode, p.resolvedDenyDomains, p.resolvedUrlRules.map(r => r.pattern)], ['open', [], ['||x.com/b']]);
});

// --- With a database ---------------------------------------------------------
test('a student gets every level in Chrome, on the Mac, in the network filter and in the results', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const tag = `i${Date.now().toString(36)}`;
  const site = name => `${name}.${tag}.example`;
  const one = async (sql, values) => (await query(sql, values)).rows[0];
  // The tests that switch it share one database, so they take turns.
  const turn = await pool.connect();
  await turn.query(`SELECT pg_advisory_lock(hashtext('test:policy_inheritance'))`);
  const saved = (await query(`SELECT key, value FROM settings WHERE key IN ('default_policy_id', 'policy_inheritance')`)).rows;
  const made = {};
  const policy = async name => (made[name] = (await one('INSERT INTO policies (name, safe_search) VALUES ($1, $2) RETURNING id', [`${tag} ${name}`, name !== 'high'])).id);
  const rule = (id, host, type) => query('INSERT INTO policy_domain_rules (policy_id, domain, rule_type) VALUES ($1, $2, $3)', [id, host, type]);
  for (const name of ['district', 'students', 'high']) await policy(name);
  const { id: user } = await one(`INSERT INTO users (email, role, google_ou, is_active) VALUES ($1, 'student', $2, true) RETURNING id`, [`${tag}@example.org`, `/${tag}/High`]);
  const lists = [];
  try {
    await query(`DELETE FROM settings WHERE key = 'policy_inheritance'`);
    await query(`INSERT INTO settings (key, value) VALUES ('default_policy_id', $1) ON CONFLICT (key) DO UPDATE SET value = $1`, [made.district]);
    for (const [name, ou] of [['students', `/${tag}`], ['high', `/${tag}/High`]]) await query(`INSERT INTO policy_assignments (policy_id, target_type, target_ou) VALUES ($1, 'ou', $2)`, [made[name], ou]);
    await rule(made.district, site('banned'), 'deny');
    await rule(made.students, site('chat'), 'deny');
    await rule(made.high, site('banned'), 'allow');
    await rule(made.high, site('listed'), 'allow');
    for (const name of ['all', 'young']) {
      const { id } = await one(`INSERT INTO blocklist_sources (name, url, format, is_active) VALUES ($1, $2, 'domain_list', true) RETURNING id`, [`${tag}${name}`, `https://${tag}${name}.example`]);
      lists.push(id);
      await redis.sadd(`classguard:blocklist:${id}`, site(name === 'all' ? 'listed' : 'young'));
      await redis.sadd('classguard:blocklist', site(name === 'all' ? 'listed' : 'young'));
    }
    await invalidateAllPolicies();
    const ask = async (host) => {
      const [p, network] = [await resolvePolicy(user, 'on_campus'), await resolveNetworkPolicy()];
      const url = `https://${host}/`;
      const mac = await blockReason(host, 'com.apple.safari', { policy: p, allowed: [] }, { hasOverride: async () => false, category: getCategoryForDomain, isBlocklisted });
      const passive = await wouldBlock(url, { policy: p, network: { ...network, mode: 'open' }, allowed: [] });
      const chrome = (await mayOpen(user, url, '10.0.0.1')).blocked;
      assert.deepEqual([!!mac, !!passive], [chrome, chrome], host);
      return { chrome, by: passive?.policies[0] };
    };
    // Off: only the closest policy counts.
    assert.equal((await resolvePolicy(user)).closest, undefined);
    assert.equal((await ask(site('chat'))).chrome, false);
    assert.equal((await ask(site('banned'))).chrome, false);

    const before = await inheritance.preview(user);
    assert.equal(before.on, false);
    assert.equal(before.groups.length, 1);
    const { changes, levels: shown } = before.groups[0];
    assert.deepEqual(shown.map(l => l.kind), ['district', 'ou', 'ou']);
    assert.deepEqual(changes.sites_blocked.list, [
      { host: site('banned'), from: `${tag} district` }, { host: site('chat'), from: `${tag} students` }, { host: site('listed'), from: `${tag} high` }]);
    assert.deepEqual(changes.overruled.list.map(s => s.host), [site('banned'), site('listed')]);
    assert.deepEqual(changes.settings, []); // settings don't change when it is turned on
    await query(`INSERT INTO browser_history (user_id, url) VALUES ($1, $2), ($1, 'https://fine.example/')`, [user, `https://${site('chat')}/room`]);
    const seen = await inheritance.visited(before.groups[0].id);
    assert.deepEqual(seen.blocked, [{ host: site('chat'), students: 1, from: `${tag} students` }]);

    await inheritance.turn(true, null);
    const row = async name => one('SELECT inherits FROM policies WHERE id = $1', [made[name]]);
    assert.deepEqual((await row('students')).inherits, ALL);
    assert.deepEqual((await row('high')).inherits, ALL.filter(n => n !== 'safe_search'));
    const now = await resolvePolicy(user);
    assert.deepEqual([now.safe_search, now.from, now.levels.length], [false, undefined, 3]);
    assert.ok(now.final.blocklists.includes(lists[0]));
    assert.deepEqual(await ask(site('chat')), { chrome: true, by: made.students });
    assert.deepEqual(await ask(site('banned')), { chrome: true, by: made.district });
    assert.deepEqual((await ask(site('listed'))).chrome, true);
    assert.equal((await studentsPerPolicy())[made.students], 1);
    assert.ok((await resolveNetworkPolicy()).blocklistIds.includes(lists[0]));

    // A list moved to one policy is no longer for everyone.
    await query('DELETE FROM policy_blocklists WHERE source_id = $1', [lists[1]]);
    await invalidateAllPolicies();
    assert.equal((await ask(site('young'))).chrome, false);
    assert.ok(!(await resolveNetworkPolicy()).blocklistIds.includes(lists[1]));
    await query('INSERT INTO policy_blocklists (policy_id, source_id) VALUES ($1, $2)', [made.students, lists[1]]);
    await invalidateAllPolicies();
    assert.equal((await ask(site('young'))).chrome, true);

    // An administrator's exception opens a site the district blocks.
    await query(`INSERT INTO site_access (student_id, host, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 hour')`, [user, site('banned')]);
    await invalidateAllPolicies();
    assert.equal((await ask(site('banned'))).chrome, false);
    assert.deepEqual(await siteAccess.reach({ target: 'policy', ids: [made.students] }), { students: 1 });

    await inheritance.turn(false, null);
    assert.equal((await ask(site('chat'))).chrome, false);
    assert.equal((await ask(site('young'))).chrome, true); // every active list again
  } finally {
    await query('DELETE FROM browser_history WHERE user_id = $1', [user]);
    await query('DELETE FROM users WHERE id = $1', [user]);
    await query(`DELETE FROM settings WHERE key IN ('default_policy_id', 'policy_inheritance')`);
    for (const s of saved) await query('INSERT INTO settings (key, value) VALUES ($1, $2)', [s.key, s.value]);
    await query('DELETE FROM policies WHERE id = ANY($1)', [Object.values(made)]);
    await query('DELETE FROM blocklist_sources WHERE id = ANY($1)', [lists]);
    for (const id of lists) await redis.del(`classguard:blocklist:${id}`);
    await redis.srem('classguard:blocklist', site('listed'), site('young'));
    await invalidateAllPolicies();
    await turn.query('SELECT pg_advisory_unlock_all()');
    turn.release();
  }
});
