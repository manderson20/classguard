// Website list import. The parsing and suggestion tests need nothing; the last
// ones use the migrated test database and Redis that CI provides.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path   = require('node:path');
const { Readable } = require('node:stream');
const { pathToFileURL } = require('node:url');
const { normalizeSite, suggestFromName, suggestFromPage, leaveOutReason } = require('../src/services/siteSuggest');
const { lookupSite, readHead, resolvePublic, isPublicIp } = require('../src/services/siteLookup');

let list;
before(async () => { list = await import(pathToFileURL(path.join(__dirname, '../../frontend/src/lib/siteList.js'))); });
const columns = text => list.detectColumns(list.parseTable(text));

test('finds the site and count columns in different exports', () => {
  const simple = columns('Number,URL,Blocks\n1,example.com,784\n2,games.example.org,"1,545"\n');
  assert.deepEqual([simple.site, simple.count, simple.category], [1, 2, -1]);
  assert.equal(simple.rows.length, 2);
  assert.equal(list.toCount(simple.rows[1][2]), 1545);
  assert.equal(list.toCount('12.00'), 12);

  const titled = columns('\ufeffBlocked report\nDate range;December\n\nDomain;Category;Total hits\nexample.com;"Games; online";5\nexample.net;News;3\n');
  assert.deepEqual([titled.site, titled.count, titled.category], [0, 2, 1]);
  assert.equal(titled.rows[0][1], 'Games; online');

  const bare = columns('example.com\nhttps://example.org/page?q=1\n');
  assert.deepEqual([bare.site, bare.count, bare.rows.length], [0, -1, 2]);

  // Nothing recognized: the person picks, so every column and row must still be there.
  const unclear = columns('name,where\nA,intranet\n');
  assert.deepEqual([unclear.site, unclear.headers, unclear.rows.length], [-1, ['name', 'where'], 1]);
  const late = columns('a|b\n1|intranet\n2|wiki\n3|fun.example\n4|x\n5|y\n6|z\n');
  assert.deepEqual([late.headers, late.rows.length], [['a', 'b'], 6], 'no row is dropped before the first site');
  assert.equal(list.detectColumns(list.parseTable('a,b\nc,d.example\n'), -1).rows.length, 2);
});

test('reads UTF-16 files and quoted line breaks', () => {
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('URL\tBlocks\nexample.com\t4\n', 'utf16le')]);
  assert.equal(columns(list.decodeFile(utf16)).site, 0);
  assert.deepEqual(list.parseTable('a,"x\ny ""z"""\n'), [['a', 'x\ny "z"']]);
});

test('matches category names from other products', () => {
  const cats = [{ slug: 'gaming', name: 'Gaming' }, { slug: 'adult', name: 'Adult / Pornography' }, { slug: 'social_media', name: 'Social Media' }];
  assert.equal(list.matchCategory('Online Games', cats), 'gaming');
  assert.equal(list.matchCategory('Social Networking', cats), 'social_media');
  assert.equal(list.matchCategory('Something else', cats), '');
});

test('turns addresses into site names and rejects what isn’t one', () => {
  assert.equal(normalizeSite('https://user@WWW.Example.com:8080/a?b').host, 'example.com');
  assert.equal(normalizeSite('*.example.com').host, 'example.com');
  assert.equal(normalizeSite('www.com').host, 'www.com');
  assert.equal(normalizeSite('name-.glitch.me').host, 'name-.glitch.me');
  for (const bad of ['', 'settings', 'www', '10.0.0.1', 'http://10.0.0.1:80/', '[::1]', 'co.uk', 'a b.com']) {
    assert.ok(normalizeSite(bad).reason, bad);
  }
});

test('leaves out shared, school and allowed sites, but not a site hosted on them', () => {
  const server = { own: ['district.example'], allowed: ['maps.vendor.example', 'tool.example'] };
  for (const host of ['google.com', 'docs.google.com', 'github.io', 's3.us-east-1.amazonaws.com', 'college.edu',
    'district.example', 'library.district.example', 'app.tool.example', 'vendor.example']) {
    assert.ok(leaveOutReason(host, server), host);
  }
  for (const host of ['somebody.github.io', 'gemini.google.com', 'notdistrict.example', 'example.com']) {
    assert.equal(leaveOutReason(host, server), null, host);
  }
});

test('suggests a category from the address', () => {
  const slug = host => suggestFromName(host)?.slug;
  assert.equal(slug('unblocked-fun.github.io'), 'unblocked_games');
  assert.equal(slug('open.spotify.com'), 'music_sound');
  assert.equal(slug('best-wallpapers.example'), 'images_memes');
  assert.equal(slug('m.facebook.com'), 'social_media');
  assert.equal(slug('games.example.com'), 'gaming');
  assert.equal(slug('freeproxies.example'), 'proxy_vpn');
  assert.equal(slug('newtool.ai'), 'ai_tools');
  assert.equal(suggestFromName('newtool.ai').sure, false);
  for (const host of ['engagement.example', 'duchess.example', 'example.com', 'sussex.example', 'firearmslaw.college.edu']) assert.equal(slug(host), undefined, host);
});

test('suggests a category from a home page', () => {
  const page = readHead('<html><head><title>Fun &amp; Free Online Games</title><meta name="description" content="Play arcade and puzzle games"></head>');
  assert.equal(page.title, 'Fun & Free Online Games');
  assert.deepEqual([suggestFromPage(page).slug, suggestFromPage(page).sure], ['gaming', true]);
  assert.equal(suggestFromPage({ title: 'Unblocked Games 77', description: 'Play free online games and arcade games' }).slug, 'unblocked_games');
  assert.equal(suggestFromPage({ title: 'Welcome' }), null);
});

test('reads a compressed home page', async () => {
  const body = require('node:zlib').gzipSync('<title>Play free online games</title>');
  const result = await lookupSite('site.example', {
    resolve: async () => '8.8.8.8',
    get: async () => Object.assign(Readable.from([body]), { statusCode: 200, complete: true, headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' } }),
  });
  assert.equal(result.slug, 'gaming');
});

test('never connects to a private address, directly or through a redirect', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '2002:a00:1::', '64:ff9b::a00:1']) {
    assert.equal(isPublicIp(ip), false, ip);
  }
  assert.ok(isPublicIp('8.8.8.8') && isPublicIp('2606:4700::1111'));
  const answers = (...ips) => ({ resolve4: async () => ips, resolve6: async () => [] });
  await assert.rejects(resolvePublic('x.example', answers('8.8.8.8', '10.0.0.1')), /public/);
  assert.equal(await resolvePublic('x.example', answers('8.8.8.8')), '8.8.8.8');

  const contacted = [];
  const redirectTo = location => ({
    resolve: async (h) => { if (h === 'inside.example') throw new Error('Not a public address'); return '8.8.8.8'; },
    get: async (url) => { contacted.push(url.hostname); return Object.assign(Readable.from([]), { statusCode: 302, headers: { location } }); },
  });
  for (const target of ['http://inside.example/', 'http://127.0.0.1/', 'http://site.example:8080/', 'file:///etc/passwd', 'http://localhost/']) {
    contacted.length = 0;
    const result = await lookupSite('site.example', redirectTo(target));
    assert.ok(['Not a public address', 'Unusual redirect'].includes(result.note), `${target}: ${result.note}`);
    assert.deepEqual(contacted, ['site.example'], target);
  }
});

const options = { skip: !HAS_DB && 'needs DATABASE_URL' };
const tag = `t${Date.now()}`;
const host = name => `${name}.${tag}.example`;

test('imports, applies to the live filter, survives a list sync and undoes', options, async () => {
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const { upsertDomains } = require('../src/services/categoryImport');
  const { analyze, save, undo, history } = require('../src/services/siteListImport');
  const live = h => redis.hget('classguard:domain:category', h);
  const rows = async h => (await query(
    `SELECT wc.slug, dc.source, dc.confidence, dc.is_override FROM domain_categories dc
     JOIN website_categories wc ON wc.id = dc.category_id WHERE dc.domain = $1 ORDER BY wc.slug`, [h])).rows;
  const listed = (h, slug) => query(
    `INSERT INTO domain_categories (domain, category_id, source, confidence) SELECT $1, id, 'ut1', 90 FROM website_categories WHERE slug = $2`, [h, slug]);

  await listed(host('listed'), 'news');
  await listed(host('same'), 'gaming');
  await query(`INSERT INTO allowlist_overrides (domain) VALUES ($1)`, [host('allowed')]);

  const found = await analyze([
    { host: `https://www.${host('unblocked')}/x`, count: 2 }, { host: host('unblocked'), count: 3 },
    { host: host('sub.listed'), count: 1 }, { host: host('allowed'), count: 1 }, { host: host('mystery'), count: 9 },
    { host: host('told'), count: 1, slug: 'sports' }, { host: 'settings', count: 4 },
  ]);
  const by = Object.fromEntries(found.rows.map(r => [r.host, r]));
  assert.deepEqual([by[host('unblocked')].group, by[host('unblocked')].count, by[host('unblocked')].suggestion.slug], ['suggest', 5, 'unblocked_games']);
  assert.equal(by[host('sub.listed')].current.slug, 'news');
  assert.equal(by[host('sub.listed')].group, 'listed');
  assert.equal(by[host('allowed')].group, 'leave');
  assert.equal(by[host('mystery')].group, 'unknown');
  assert.equal(by[host('told')].suggestion.slug, 'sports');
  assert.equal(found.invalid[0].value, 'settings');

  const first = await save({ name: tag, userId: null, sites: [
    { host: host('new'), slug: 'gaming' }, { host: host('listed'), slug: 'gaming' }, { host: host('same'), slug: 'gaming' }] });
  assert.deepEqual([first.saved, first.unchanged], [3, 0]);
  assert.deepEqual([await live(host('new')), await live(host('listed'))], ['gaming', 'gaming']);
  assert.ok((await history()).some(h => h.id === first.id && h.site_count === 3));
  assert.equal((await analyze([{ host: host('new') }])).rows[0].group, 'manual');

  const again = await save({ name: tag, userId: null, sites: [{ host: host('new'), slug: 'gaming' }] });
  assert.deepEqual([again.id, again.saved, again.unchanged], [null, 0, 1]);

  await upsertDomains([{ domain: host('new'), slug: 'gaming' }], 'ut1');
  assert.deepEqual(await rows(host('new')), [{ slug: 'gaming', source: 'manual', confidence: 100, is_override: true }]);

  const second = await save({ name: tag, userId: null, sites: [{ host: host('new'), slug: 'news' }] });
  assert.equal(await live(host('new')), 'news');
  assert.deepEqual(await undo(first.id), { undone: 2, kept: 1, rules_undone: 0, rules_kept: 0 });
  assert.deepEqual(await rows(host('listed')), [{ slug: 'news', source: 'ut1', confidence: 90, is_override: false }]);
  assert.deepEqual(await rows(host('same')), [{ slug: 'gaming', source: 'ut1', confidence: 90, is_override: false }]);
  assert.equal(await live(host('listed')), 'news');
  assert.equal(await live(host('new')), 'news');
  assert.deepEqual(await undo(second.id), { undone: 1, kept: 0, rules_undone: 0, rules_kept: 0 });
  assert.deepEqual(await rows(host('new')), []);
  assert.equal(await live(host('new')), null);
  assert.equal(await undo(second.id), null);

  await assert.rejects(save({ name: tag, sites: [{ host: host('x'), slug: 'nope' }] }), /Choose a category/);
  await assert.rejects(analyze([]), /no sites/);
});

test('blocks per policy, opens single sites and undoes both', options, async () => {
  const { query } = require('../src/db');
  const { save, undo } = require('../src/services/siteListImport');
  const { resolvePolicy, resolveNetworkPolicy, invalidatePolicy } = require('../src/services/policyResolver');
  const id = async (sql, values) => (await query(sql, values)).rows[0].id;
  const policy = name => id('INSERT INTO policies (name) VALUES ($1) RETURNING id', [`${name} ${tag}`]);
  const [students, staff] = [await policy('Students'), await policy('Staff')];
  const user = (name, p) => id(
    `WITH u AS (INSERT INTO users (email, full_name, role) VALUES ($1, $1, 'student') RETURNING id),
          a AS (INSERT INTO policy_assignments (policy_id, target_type, target_id) SELECT $2, 'student', id FROM u)
     SELECT id FROM u`, [`${name}@${tag}.example`, p]);
  const [student, teacher] = [await user('student', students), await user('teacher', staff)];
  const rules = async p => Object.fromEntries((await query(
    `SELECT domain AS k, rule_type AS v FROM policy_domain_rules WHERE policy_id = $1
     UNION ALL SELECT wc.slug, r.action FROM policy_category_rules r JOIN website_categories wc ON wc.id = r.category_id WHERE r.policy_id = $1`, [p])).rows.map(r => [r.k, r.v]));
  const denied = async (u) => { await invalidatePolicy(u); return (await resolvePolicy(u)).resolvedDenyDomains.filter(d => d.endsWith(tag + '.example')).sort(); };

  await query(`INSERT INTO policy_domain_rules (policy_id, domain, rule_type) VALUES ($1, $2, 'deny'), ($1, $3, 'allow')`, [staff, host('art'), host('kept')]);
  const sites = [
    { host: host('mirror'), slug: 'unblocked_games' }, { host: host('good'), slug: 'unblocked_games' }, { host: host('kept'), slug: 'unblocked_games' },
    { host: host('art'), slug: 'images_memes' }, { host: host('bets'), slug: 'gambling' }, { host: host('old'), slug: 'news', keep: true },
  ];
  const plain = await save({ name: tag, userId: null, sites });
  assert.deepEqual([plain.saved, plain.rules], [5, 0], 'no choice, no policy change, and kept sites are not saved');
  // Gambling is blocked by default, so it's now blocked in Chrome as well.
  assert.deepEqual([await denied(student), await denied(teacher)], [[host('bets')], [host('art'), host('bets')].sort()]);

  const first = await save({ name: tag, userId: null, sites, blocking: [
    { policy_id: students, categories: { unblocked_games: 'block' }, sites: { [host('good')]: 'allow', [host('art')]: 'block' } },
    { policy_id: staff, categories: { unblocked_games: 'allow', gambling: 'allow', images_memes: 'allow' }, sites: {} },
  ] });
  assert.deepEqual(await rules(students), { unblocked_games: 'block', [host('good')]: 'allow', [host('art')]: 'deny' });
  assert.deepEqual(await rules(staff), { [host('art')]: 'allow', [host('kept')]: 'allow', [host('bets')]: 'allow' }, 'opens listed sites, never the category');
  assert.equal(first.rules, 5);
  assert.ok((await denied(student)).includes(host('mirror')));
  assert.ok(!(await denied(teacher)).includes(host('mirror')), 'staff keep a site students lost');

  const second = await save({ name: tag, userId: null, sites, blocking: [{ policy_id: staff, categories: { unblocked_games: 'block' }, sites: { [host('bets')]: 'block' } }] });
  assert.deepEqual(second.still_open, [{ policy: `Staff ${tag}`, sites: [host('kept')] }]);
  await assert.rejects(undo(first.id), e => e.status === 403);
  assert.deepEqual([(await undo(first.id, { canEditPolicies: true })).rules_undone, await rules(students)], [4, {}]);
  await undo(second.id, { canEditPolicies: true });
  assert.deepEqual(await rules(staff), { [host('art')]: 'deny', [host('kept')]: 'allow' }, 'undoing out of order still ends where it began');
  assert.equal((await resolveNetworkPolicy()).blockedCategories.includes('unblocked_games'), false);

  // On a downloaded blocklist, or below a site that is: "Don't block" needs a rule.
  const redis = require('../src/redis');
  await redis.sadd('classguard:blocklist', host('onlist'));
  const listed = await save({ name: tag, userId: null, sites: [{ host: host('www2.onlist'), slug: 'news' }, { host: host('offlist'), slug: 'news' }],
    blocking: [{ policy_id: students, categories: { news: 'allow' }, sites: {} }] }).finally(() => redis.srem('classguard:blocklist', host('onlist')));
  assert.deepEqual(await rules(students), { [host('www2.onlist')]: 'allow' }, 'only the site on the blocklist needs a rule');
  await undo(listed.id, { canEditPolicies: true });

  const { policiesFor } = require('../src/services/siteListBlocking');
  const reached = async () => Object.fromEntries((await policiesFor([])).map(p => [p.id, p.has_students]));
  await query(`UPDATE users SET role = 'teacher' WHERE id = $1`, [teacher]);
  const has = await reached();
  assert.deepEqual([has[students], has[staff]], [true, false], 'a policy without student accounts does nothing in Chrome');

  const nope = blocking => assert.rejects(save({ name: tag, sites, blocking }), e => e.status === 400);
  await nope([{ policy_id: students, sites: { 'other.example': 'block' } }]);
  await nope([{ policy_id: students, categories: { news: 'monitor' } }]);
  await nope([{ policy_id: '00000000-0000-0000-0000-000000000000', categories: { news: 'block' } }]);
});

after(async () => {
  if (!HAS_DB) return;
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const { rows } = await query('DELETE FROM domain_categories WHERE domain LIKE $1 RETURNING domain', [`%.${tag}.example`]);
  if (rows.length) await redis.hdel('classguard:domain:category', ...rows.map(r => r.domain));
  await query('DELETE FROM allowlist_overrides WHERE domain LIKE $1', [`%.${tag}.example`]);
  await query('DELETE FROM category_imports WHERE name = $1', [tag]);
  await query('DELETE FROM users WHERE email LIKE $1', [`%@${tag}.example`]);
  await query('DELETE FROM policies WHERE name LIKE $1', [`% ${tag}`]);
});
