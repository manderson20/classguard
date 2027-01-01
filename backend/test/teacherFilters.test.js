// My Filters: what teachers can save, share and use in a class, and that the
// school's blocks still win. Uses the migrated test database and Redis.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

test('filters: saving, sharing, copying and using them in a class', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  // Passive Mode for this test only, never the shared setting.
  let passive = false;
  require('../src/services/dryRun').isOn = async () => passive;
  const { mayOpen, whyChromeBlocked } = require('../src/services/passiveMode');
  const { resolvePolicy, invalidatePolicy } = require('../src/services/policyResolver');
  const { blockReason } = require('../src/services/macSiteFilter');
  const tag = `tf${Date.now().toString(36)}`;
  const app = express();
  app.use(express.json());
  app.use('/scenes', require('../src/routes/scenes'));
  app.use('/school-filters', require('../src/routes/schoolFilters'));
  app.use('/classes', require('../src/routes/classes'));
  const server = http.createServer(app);
  await new Promise(done => server.listen(0, '127.0.0.1', done));

  const user = async (name, role) => {
    const { rows: [u] } = await query(
      `INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, $3, $4) RETURNING id`, [`${tag}-${name}`, `${name}-${tag}@s.example`, `${name} ${tag}`, role]);
    return { id: u.id, token: jwt.sign({ userId: u.id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const call = async (who, method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}` },
    });
    return { status: res.status, body: await res.json() };
  };
  const ok = async (...args) => {
    const { status, body } = await call(...args);
    assert.ok(status < 300, `${args[1]} ${args[2]}: ${status} ${JSON.stringify(body)}`);
    return body;
  };
  const site = name => `${name}-${tag}.example`;
  const ids = [];

  try {
    const [ann, ben, cam, boss, kid] = [await user('ann', 'teacher'), await user('ben', 'teacher'), await user('cam', 'teacher'), await user('boss', 'superadmin'), await user('kid', 'student')];
    ids.push(...[ann, ben, cam, boss, kid].map(u => u.id));
    const { rows: [group] } = await query('INSERT INTO groups (name) VALUES ($1) RETURNING id', [`Science ${tag}`]);
    await query('INSERT INTO group_members (group_id, user_id) VALUES ($1, $2)', [group.id, cam.id]);

    // --- Saving
    const mine = await ok(ann, 'POST', '/scenes', {
      name: 'Research', allowed_domains: [`https://www.${site('good')}/page`, site('bad'), site('games')],
      open_urls: [`${site('start')}/unit-3`], max_tabs: 4, mac_apps: [{ id: 'com.example.chat', name: 'Chat' }],
    });
    assert.deepEqual(mine.allowed_domains, [site('good'), site('bad'), site('games'), site('start')], 'a site that opens with class is allowed too');
    assert.deepEqual(mine.open_urls, [`https://${site('start')}/unit-3`]);
    assert.equal(mine.scope, 'mine');
    for (const [body, message] of [
      [{ name: 'x', allowed_domains: [] }, /at least one/], [{ allowed_domains: [site('a')] }, /a name/], [{ name: 'x', allowed_domains: ['not a site'] }, /isn't a website/],
      [{ name: 'x', kind: 'block' }, /something/], [{ name: 'x', kind: 'block', max_tabs: 0 }, /tab limit/], [{ name: 'x', kind: 'block', open_urls: ['javascript:alert(1)'] }, /isn't a website/],
      [{ name: 'x', kind: 'block', mac_apps: [{ id: 'com.apple.finder', name: 'Finder' }] }, /Finder can't be blocked/],
      [{ name: 'x', kind: 'block', blocked_domains: [site('a')], open_urls: [`www.${site('a')}`] }, /blocked list/],
    ]) {
      const { status, body: answer } = await call(ann, 'POST', '/scenes', body);
      assert.equal(status, 400);
      assert.match(answer.error, message);
    }
    assert.equal((await call(ann, 'POST', '/scenes', { name: 'Research', allowed_domains: [site('a')] })).status, 409);

    // --- Sharing: with a person who can change it, and a group that can't
    const seen = async (who) => (await ok(who, 'GET', '/scenes')).filter(f => f.id === mine.id).map(f => [f.scope, f.can_edit]);
    assert.deepEqual([await seen(ann), await seen(ben), await seen(cam)], [[['mine', true]], [], []]);
    assert.equal((await call(ben, 'GET', `/scenes/${mine.id}/shares`)).status, 404);
    const found = await ok(ann, 'GET', `/scenes/share-with?search=${tag}`);
    assert.deepEqual(found.people.map(p => p.user_id).sort(), [ben.id, cam.id, boss.id].sort(), 'never students');
    assert.deepEqual(found.groups, [{ group_id: group.id, name: `Science ${tag}`, staff: 1 }]);
    const shares = await ok(ann, 'PUT', `/scenes/${mine.id}/shares`, { shares: [{ user_id: ben.id, can_edit: true }, { group_id: group.id }, { user_id: kid.id }] });
    assert.deepEqual(shares.map(s => [s.user_id || s.group_id, s.can_edit]), [[ben.id, true], [group.id, false]]);
    assert.deepEqual([await seen(ben), await seen(cam)], [[['shared', true]], [['shared', false]]]);
    assert.deepEqual((await ok(ann, 'GET', '/scenes'))[0].shared_with, [`Science ${tag}`, `ben ${tag}`]);
    const edit = { ...mine, name: 'Research week' };
    assert.equal((await call(cam, 'PUT', `/scenes/${mine.id}`, edit)).status, 403);
    await ok(ben, 'PUT', `/scenes/${mine.id}`, edit);
    assert.equal((await call(ben, 'DELETE', `/scenes/${mine.id}`)).status, 403);
    assert.equal((await call(ben, 'PUT', `/scenes/${mine.id}/shares`, { shares: [] })).status, 403);
    const copied = await ok(cam, 'POST', `/scenes/${mine.id}/copy`);
    assert.deepEqual([copied.name, copied.scope, copied.max_tabs, copied.shared_with], ['Research week', 'mine', 4, []]);

    // --- Import: a name in use gets a number, a broken one is left out
    const imported = await ok(cam, 'POST', '/scenes/import', { filters: [copied, { name: 'Broken', allowed_domains: ['?'] }, { name: 'No games', kind: 'block', blocked_categories: ['gaming', 'made_up'] }] });
    assert.deepEqual([imported.added.map(f => f.name), imported.skipped.map(f => f.name)], [['Research week (2)', 'No games'], ['Broken']]);
    const noGames = (await ok(cam, 'GET', '/scenes')).find(f => f.name === 'No games');
    assert.deepEqual(noGames.blocked_categories, ['gaming']);

    // --- School filters
    await ok(ann, 'POST', `/scenes/${mine.id}/suggest`);
    assert.equal((await call(ann, 'GET', '/school-filters')).status, 403);
    assert.deepEqual((await ok(boss, 'GET', '/school-filters')).suggested.filter(s => s.id === mine.id).map(s => s.owner_name), [`ann ${tag}`]);
    await ok(ann, 'PUT', `/scenes/${mine.id}`, { ...mine, name: `School ${tag}` });
    const { added } = await ok(boss, 'POST', `/school-filters/suggestions/${mine.id}`, { accept: true });
    assert.equal((await call(boss, 'POST', `/school-filters/suggestions/${mine.id}`, { accept: true })).status, 404);
    const all = await ok(ann, 'GET', '/scenes');
    assert.deepEqual(all.filter(f => f.name === `School ${tag}`).map(f => [f.scope, f.can_edit, f.suggested]).sort(), [['mine', true, 'added'], ['school', false, null]]);
    assert.equal((await call(ann, 'PUT', `/scenes/${added.id}`, mine)).status, 403);
    assert.equal((await call(boss, 'DELETE', `/school-filters/${mine.id}`)).status, 404, 'a teacher\'s filter is not a school filter');
    await ok(boss, 'DELETE', `/school-filters/${added.id}`);

    // --- In a class. The school blocks one site by name and one by category.
    const { rows: [policy] } = await query('INSERT INTO policies (name) VALUES ($1) RETURNING id', [`Policy ${tag}`]);
    await query(`INSERT INTO policy_assignments (policy_id, target_type, target_id, location) VALUES ($1, 'student', $2, 'any')`, [policy.id, kid.id]);
    await query(`INSERT INTO policy_domain_rules (policy_id, domain, rule_type) VALUES ($1, $2, 'deny'), ($1, $3, 'allow'), ($1, $4, 'allow')`, [policy.id, site('bad'), site('always'), `lab.${site('good')}`]);
    await query(`INSERT INTO policy_category_rules (policy_id, category_id, action) SELECT $1, id, 'block' FROM website_categories WHERE slug = 'gaming'`, [policy.id]);
    await redis.hset('classguard:domain:category', site('games'), 'gaming', site('video'), 'streaming');
    await query('INSERT INTO allowlist_overrides (domain) VALUES ($1)', [site('district')]);
    const { rows: [cls] } = await query('INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [`Class ${tag}`, ann.id]);
    await query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [cls.id, kid.id]);

    const lesson = await ok(ann, 'POST', `/classes/${cls.id}/lessons`, { filter_id: mine.id });
    assert.deepEqual([lesson.restriction_mode, lesson.filter_name, lesson.max_tabs], ['focus', `School ${tag}`, 4]);
    let now = await resolvePolicy(kid.id);
    assert.equal(now.mode, 'lesson');
    for (const host of [site('good'), site('start'), site('district'), 'accounts.google.com']) assert.ok(now.resolvedAllowDomains.includes(host), host);
    assert.ok(!now.resolvedAllowDomains.includes(site('always')), 'the policy allows it, but the teacher does not list it');
    assert.deepEqual(now.schoolAllowDomains, [`lab.${site('good')}`], 'a part of a listed site the policy allows');
    assert.deepEqual(now.lessonSchoolBlocked, [site('bad'), site('games')]);
    assert.deepEqual([now.lessonMaxTabs, now.lessonOpenUrls], [4, mine.open_urls]);
    const { rows: apps } = await query('SELECT app_id FROM mac_app_blocks WHERE student_id = $1', [kid.id]);
    assert.deepEqual(apps.map(a => a.app_id), ['com.example.chat']);

    const onMac = (host, appId = 'com.apple.Safari') => blockReason(host, appId, { policy: now, allowed: [] }, {
      hasOverride: async () => false, isBlocklisted: async () => false, category: async h => redis.hget('classguard:domain:category', h) });
    assert.deepEqual([await onMac(site('good')), await onMac(site('always')), await onMac(site('other')), await onMac(site('other'), 'com.example.word')], [null, 'lesson_mode', 'lesson_mode', null]);
    assert.deepEqual([await onMac(site('bad')), await onMac(site('bad'), 'com.example.word'), await onMac(site('games'), 'com.example.word')], ['lesson_mode', 'deny_list', 'deny_list']);

    // What Chrome hears as a page opens: open, or who blocks it
    const asked = async (host) => {
      const { blocked, byTeacher } = await mayOpen(kid.id, `https://${host}/`);
      return !blocked ? 'open' : byTeacher ? 'teacher' : 'school';
    };
    const askAll = async (...hosts) => { const out = []; for (const h of hosts) out.push(await asked(h)); return out; };
    const part = name => `${name}.${site('good')}`;
    await redis.hset('classguard:domain:category', part('play'), 'gaming', part('lab'), 'gaming', part('tv'), 'streaming');
    await redis.sadd('classguard:blocklist', part('listed'), site('listed'));
    const inFocus = [site('good'), part('docs'), part('lab'), site('district'), 'accounts.google.com', part('play'), part('listed'), site('games'), site('bad'), site('always'), site('other')];
    assert.deepEqual(await askAll(...inFocus), ['open', 'open', 'open', 'open', 'open', 'school', 'school', 'school', 'school', 'teacher', 'teacher'], 'the school\'s lists also close a part of a listed site');
    assert.equal(await whyChromeBlocked(kid.id, `https://${part('play')}/`), 'category:gaming');
    passive = true;
    assert.deepEqual(await askAll(...inFocus), ['open', 'open', 'open', 'open', 'open', 'open', 'open', 'open', 'open', 'teacher', 'teacher'], 'Passive Mode only keeps the teacher\'s limits');
    passive = false;

    // The same class under a policy that blocks by default
    await query(`UPDATE policies SET default_action = 'block' WHERE id = $1`, [policy.id]);
    await invalidatePolicy(kid.id);
    now = await resolvePolicy(kid.id);
    assert.deepEqual(now.lessonAllowDomains, [], 'nothing on the teacher\'s list is on the school\'s');
    assert.ok(now.resolvedAllowDomains.some(d => d === 'accounts.google.com'), 'signing in still works');
    assert.deepEqual(await askAll(site('good'), part('lab'), site('always'), site('district'), 'accounts.google.com', site('other')), ['school', 'open', 'teacher', 'open', 'open', 'teacher']);
    await query(`UPDATE policies SET default_action = 'allow' WHERE id = $1`, [policy.id]);

    // The school opens one: it opens in class because the teacher lists it, and a site the teacher doesn't list stays closed.
    await query(`INSERT INTO site_access (student_id, host) VALUES ($1, $2), ($1, $3)`, [kid.id, site('bad'), site('unlisted')]);
    await invalidatePolicy(kid.id);
    now = await resolvePolicy(kid.id);
    assert.ok(now.resolvedAllowDomains.includes(site('bad')));
    assert.ok(now.schoolAllowDomains.includes(site('bad')), 'over the school\'s own block');
    assert.ok(!now.resolvedAllowDomains.includes(site('unlisted')));

    // Change it in the middle of class to one that blocks
    await ok(ann, 'PATCH', `/classes/${cls.id}/lessons/${lesson.id}`, { restriction_mode: 'block', blocked_domains: [site('always')], blocked_categories: ['streaming'] });
    now = await resolvePolicy(kid.id);
    assert.deepEqual([now.mode, now.lessonDenyDomains, now.lessonBlockedCategories, now.lessonMaxTabs], ['standard', [site('always')], ['streaming'], undefined]);
    assert.ok(now.resolvedDenyDomains.includes(site('bad')));
    assert.deepEqual([await onMac(site('always'), 'com.example.word'), await onMac(site('video')), await onMac(site('other'))], ['lesson_mode', 'lesson_mode', null]);
    const inBlock = [site('always'), site('video'), part('tv'), site('games'), site('listed'), site('bad'), site('other')];
    assert.deepEqual(await askAll(...inBlock), ['teacher', 'teacher', 'teacher', 'school', 'school', 'open', 'open'], 'bad is open by request');
    passive = true;
    assert.deepEqual(await askAll(...inBlock), ['teacher', 'teacher', 'teacher', 'open', 'open', 'open', 'open']);
    passive = false;
    await query(`UPDATE policies SET default_action = 'block' WHERE id = $1`, [policy.id]);
    await invalidatePolicy(kid.id);
    assert.deepEqual(await askAll(site('always'), site('video'), site('other')), ['teacher', 'teacher', 'school']);
    await query(`UPDATE policies SET default_action = 'allow' WHERE id = $1`, [policy.id]);
    await invalidatePolicy(kid.id);
    assert.equal((await query('SELECT 1 FROM mac_app_blocks WHERE student_id = $1', [kid.id])).rows.length, 0);
    const added2 = await ok(ann, 'PATCH', `/classes/${cls.id}/lessons/${lesson.id}`, { blocked_domains: [site('x')] });
    assert.deepEqual([added2.restriction_mode, added2.blocked_domains, added2.blocked_categories], ['block', [site('x')], ['streaming']], 'only what is sent changes');
    assert.equal((await call(ann, 'PATCH', `/classes/${cls.id}/lessons/${lesson.id}`, { restriction_mode: 'nonsense' })).status, 400);
    assert.equal((await call(ann, 'POST', `/classes/${cls.id}/lessons`, { filter_id: noGames.id })).status, 404, 'someone else\'s filter');
    await ok(ann, 'DELETE', `/scenes/${mine.id}`);
    await ok(ann, 'DELETE', `/classes/${cls.id}/lessons/${lesson.id}`);
  } finally {
    server.close();
    await query('DELETE FROM allowlist_overrides WHERE domain = $1', [site('district')]);
    await redis.hdel('classguard:domain:category', site('games'), site('video'), `play.${site('good')}`, `lab.${site('good')}`, `tv.${site('good')}`);
    await redis.srem('classguard:blocklist', `listed.${site('good')}`, site('listed'));
    await query('DELETE FROM lesson_sessions WHERE teacher_id = ANY($1)', [ids]);
    await query('DELETE FROM classes WHERE teacher_id = ANY($1)', [ids]);
    await query('DELETE FROM policies WHERE name LIKE $1', [`%${tag}`]);
    await query('DELETE FROM groups WHERE name LIKE $1', [`%${tag}`]);
    await query('DELETE FROM users WHERE id = ANY($1)', [ids]);
  }
});
