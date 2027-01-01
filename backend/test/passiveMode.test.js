// What passive mode records and compares. The switch itself is tested in
// dryRun.test.js. The last tests need the migrated test database and Redis.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const passive = require('../src/services/passiveMode');

const lookup = {
  chromeSites: async cats => new Set(cats.includes('games') ? ['mygames.test'] : []),
  isBlocklisted: async h => h === 'malware.test',
  category: async h => (h.endsWith('games.test') ? 'games' : null),
};
const policy = {
  mode: 'standard', resolvedAllowDomains: ['ok.test'], resolvedDenyDomains: ['bad.test'], blockedCategories: ['games'], block_direct_ip: true,
  resolvedUrlRules: [{ pattern: '||video.test/watch?v=1^', rule_type: 'deny' }, { pattern: 'bad.test/fine', rule_type: 'allow' }],
};
const network = { mode: 'standard', resolvedAllowDomains: [], resolvedDenyDomains: ['schoolonly.test'], blockedCategories: ['games'] };
const check = async (url, change = {}, net = {}) => {
  const r = await passive.wouldBlock(url, { policy: { ...policy, ...change }, network: { ...network, ...net }, allowed: ['always.test'] }, lookup);
  return r && `${r.reason} ${r.scope}`;
};

test('a site opened by an unblock request is not one that would be blocked', async () => {
  assert.equal(await check('https://schoolonly.test/'), 'deny_list school');
  assert.equal(await check('https://www.schoolonly.test/', { siteAccess: [{ host: 'schoolonly.test', until: null }], resolvedAllowDomains: ['schoolonly.test'] }), null);
});

test('works out what Chrome and the network filter would block', async () => {
  assert.equal(await check('https://www.bad.test/x'), 'deny_list anywhere');
  assert.equal(await check('https://bad.test/fine'), null);
  assert.equal(await check('https://notbad.test/'), null);
  assert.equal(await check('https://m.video.test/watch?v=1&t=2'), 'url_rule anywhere');
  assert.equal(await check('https://video.test/watch?v=12'), null);
  assert.equal(await check('https://play.mygames.test/'), 'category:games anywhere');
  assert.equal(await check('https://games.test/'), 'category:games anywhere', 'downloaded lists count away from school too');
  assert.equal(await check('https://games.test/', { blockedCategories: [] }), 'category:games school');
  assert.equal(await check('https://schoolonly.test/'), 'deny_list school');
  assert.equal(await check('https://malware.test/'), 'blocklist anywhere');
  assert.equal(await check('https://ok.test/', {}, { defaultAction: 'block' }), 'default_deny school', 'a student policy can’t loosen the network');
  assert.equal(await check('https://always.test/', {}, { defaultAction: 'block' }), null);
  assert.equal(await check('https://other.test/', { defaultAction: 'block' }), 'default_deny anywhere');
  assert.equal(await check('https://ok.test/', { defaultAction: 'block' }), null);
  assert.equal(await check('http://10.0.0.5/', { defaultAction: 'block' }), null);
  assert.equal(await check('http://8.8.8.8/'), 'direct_ip anywhere');
  assert.equal(await check('http://10.0.0.5/'), null);
  assert.equal(await check('http://[2001:db8::1]/'), 'direct_ip anywhere');
  assert.equal(await check('chrome://settings'), null);
});

test('counts sites without students, and compares them with another list', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const { query } = require('../src/db');
  const { insertBrowserHistoryBatch, insertDnsLogBatch } = require('../src/services/scheduler');
  const tag = `p${Date.now().toString(36)}`;
  const site = name => `${name}-${tag}.example`;
  const { rows: [{ id: policyId }] } = await query('INSERT INTO policies (name) VALUES ($1) RETURNING id', [`Passive ${tag}`]);
  await query(`INSERT INTO policy_domain_rules (policy_id, domain, rule_type) VALUES ($1, $2, 'deny'), ($1, $3, 'deny')`, [policyId, site('both'), site('ours')]);
  const visit = (event, name, extra) => ({ event, url: `https://www.${site(name)}/page`, ts: String(Date.now()), would_block: 'deny_list', would_scope: 'anywhere', ...extra });
  try {
    await insertBrowserHistoryBatch([
      visit('attempt', 'ours'), visit('navigation', 'ours'), visit('attempt', 'both'), visit('attempt', 'both'),
      visit('navigation', 'fine', { would_block: '', would_scope: '' }),
    ]);
    const { rows: history } = await query('SELECT url FROM browser_history WHERE url LIKE $1', [`%${tag}%`]);
    assert.equal(history.length, 2, 'an attempt isn’t browsing history');

    const pages = await passive.list({ search: tag });
    assert.deepEqual(pages.results.map(r => [r.host, r.tried, r.opened, r.reasons[0]]), [
      [site('both'), 2, 0, 'Blocked site'], [site('ours'), 1, 1, 'Blocked site']]);
    assert.deepEqual((await passive.list({ search: tag, stopped: true })).results.map(r => r.host), [site('both')]);

    const dns = { timestamp: String(Date.now()), sourceIp: '10.0.0.9', dryRun: 'true', action: 'dry_run_blocked' };
    await insertDnsLogBatch([
      { ...dns, domain: site('net'), blockReason: 'blocklist' }, { ...dns, domain: site('net'), blockReason: 'blocklist' },
      { ...dns, domain: site('lesson'), blockReason: 'lesson_mode' }, { ...dns, domain: site('mac'), blockReason: 'deny_list', via: 'mac' },
      { ...dns, domain: site('real'), blockReason: 'blocklist', dryRun: 'false', action: 'blocked' },
    ]);
    assert.deepEqual((await passive.list({ source: 'network', search: tag })).results.map(r => [r.host, r.tried]), [[site('net'), 2]]);
    assert.deepEqual((await passive.list({ source: 'mac', search: tag })).results.map(r => [r.host, r.anywhere]), [[site('mac'), true]]);
    await assert.rejects(passive.list({ source: 'x' }), { status: 400 });

    const result = await passive.compare({ policyId, sites: [
      { site: `https://www.${site('both')}/`, count: 7 }, { site: site('both'), count: 1 }, { site: site('theirs'), count: 3 }, { site: 'not a site' }] });
    assert.deepEqual(result.both.map(r => [r.site, r.count, r.reason]), [[site('both'), 8, 'Blocked site']]);
    assert.deepEqual(result.only_theirs.map(r => r.site), [site('theirs')]);
    assert.deepEqual(result.only_ours.filter(r => r.site.includes(tag)).map(r => [r.site, r.count]), [[site('ours'), 1]]);
    assert.equal(result.invalid, 1);

    await query(`INSERT INTO passive_results (day, source, host, reason, scope, tried) VALUES (CURRENT_DATE, 'chrome', $1, 'deny_list', 'anywhere', 1)`, [`=1+${tag}`]);
    const lines = (await passive.csv({ source: 'chrome' })).split('\r\n');
    assert.match(lines[0], /^"#","URL","Block count"/);
    assert.ok(lines.some(l => l.includes(`"'=1+${tag}"`)), 'a site name can’t be a formula');
  } finally {
    await query('DELETE FROM passive_results WHERE host LIKE $1', [`%${tag}%`]);
    await query('DELETE FROM browser_history WHERE url LIKE $1', [`%${tag}%`]);
    await query('DELETE FROM dns_logs WHERE domain LIKE $1', [`%${tag}%`]);
    await query('DELETE FROM policies WHERE id = $1', [policyId]);
  }
});

test('test classes: found by name or teacher, and their students are listed for the filters', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const tag = `c${Date.now().toString(36)}`;
  const person = async (name, role) => (await query('INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id', [`${name}.${tag}@example.test`, `${name} ${tag}`, role])).rows[0].id;
  const teacher = await person('teach', 'teacher'), kid = await person('kid', 'student');
  const { rows: [{ id }] } = await query('INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [`Period 3 ${tag}`, teacher]);
  await query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [id, kid]);
  const listed = () => redis.sismember('classguard:passive-test-students', kid);
  try {
    assert.deepEqual((await passive.findClasses(`TEACH ${tag}`)).map(c => [c.id, c.students]), [[id, 1]]);
    assert.ok((await passive.setTestClass(id, true, teacher)).some(c => c.id === id));
    await passive.setTestClass(id, true, teacher); // twice does no harm
    assert.equal(await listed(), 1);
    assert.deepEqual(await passive.findClasses(tag), [], 'already added');
    await passive.setTestClass(id, false, teacher);
    assert.equal(await listed(), 0);
    await assert.rejects(passive.setTestClass('00000000-0000-0000-0000-000000000000', true, teacher), { status: 404 });
    await assert.rejects(passive.setTestClass('x', true, teacher), { status: 404 });
  } finally {
    await query('DELETE FROM classes WHERE id = $1', [id]);
    await query('DELETE FROM audit_log WHERE actor_id = $1', [teacher]);
    await query('DELETE FROM users WHERE id = ANY($1)', [[teacher, kid]]);
  }
});
