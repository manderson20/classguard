// Which sites a student's Mac may connect to: the rules by themselves, and the
// real API with a database and Redis. The second part is skipped without them.
const { test, before, after } = require('node:test');
const assert  = require('node:assert/strict');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { lockMacAppConfig, unlockMacAppConfig } = require('./helpers/macAppConfig');
const { pool } = require('../src/db');
const redis = require('../src/redis');
const { blockReason, cleanHost, isOtherBrowser } = require('../src/services/macSiteFilter');
const { buildProfile } = require('../src/services/macApp');

const SAFARI = 'com.apple.Safari', CHROME = 'com.google.Chrome.helper', WORD = 'com.microsoft.Word';

const lists = { hasOverride: async () => false, isBlocklisted: async h => h === 'malware.test', category: async h => (h.endsWith('games.test') ? 'games' : null) };
const policy = { mode: 'standard', defaultAction: 'allow', resolvedAllowDomains: ['ok.games.test'], resolvedDenyDomains: ['bad.test'], blockedCategories: ['games'] };
const check = (host, app = SAFARI, change = {}, more = {}, lookup = {}) =>
  blockReason(host, app, { policy: { ...policy, ...change }, allowed: ['always.test'], ...more }, { ...lists, ...lookup });

test('normal rules apply to every app', async () => {
  for (const app of [SAFARI, CHROME, WORD, null]) {
    assert.equal(await check('bad.test', app), 'deny_list');
    assert.equal(await check('www.bad.test', app), 'deny_list');
    assert.equal(await check('notbad.test', app), null, 'only whole names match');
    assert.equal(await check('games.test', app), 'category:games');
    assert.equal(await check('ok.games.test', app), null, 'the allow list wins');
    assert.equal(await check('malware.test', app), 'blocklist');
    assert.equal(await check('news.test', app), null);
    assert.equal(await check('mask.icloud.com', app), 'private_relay');
  }
  assert.equal(await check('bad.test', SAFARI, {}, { allowed: ['bad.test'] }), null);
  assert.equal(await check('games.test', SAFARI, {}, {}, { hasOverride: async () => true }), null);
  assert.equal(await check('bad.test', SAFARI, { mode: 'open' }), null);
});

test('lists of allowed sites only limit browsers other than Chrome', async () => {
  const lesson = { mode: 'lesson', resolvedAllowDomains: ['lesson.test'] };
  assert.equal(await check('news.test', SAFARI, lesson), 'lesson_mode');
  assert.equal(await check('www.lesson.test', SAFARI, lesson), null);
  assert.equal(await check('accounts.google.com', SAFARI, lesson), null);
  assert.equal(await check('news.test', CHROME, lesson), null);
  assert.equal(await check('news.test', WORD, lesson), null);
  assert.equal(await check('games.test', WORD, lesson), 'category:games', 'normal rules still count');
  assert.equal(await check('news.test', SAFARI, { defaultAction: 'block' }), 'default_deny');
  assert.equal(await check('ok.games.test', SAFARI, { mode: 'penalty_box', penaltyAllowDomains: ['math.test'] }), 'penalty_box');
  assert.equal(await check('math.test', SAFARI, { mode: 'penalty_box', penaltyAllowDomains: ['math.test'] }), null);
  assert.equal(await check('forms.test', SAFARI, { mode: 'lockdown', lockdownTargetUrl: 'https://forms.test/quiz' }), null);
  assert.equal(await check('news.test', SAFARI, { mode: 'lockdown', lockdownTargetUrl: null }), 'lockdown');
});

test('site names and browsers', () => {
  assert.equal(cleanHost('WWW.Example.COM.'), 'www.example.com');
  for (const bad of ['', null, 'localhost', '10.0.0.1', '::1', 'a b.com', "x';--.com/", 'a..com', `${'a'.repeat(260)}.com`]) assert.equal(cleanHost(bad), null, String(bad));
  assert.ok(isOtherBrowser('org.mozilla.firefox') && isOtherBrowser(SAFARI) && isOtherBrowser('com.microsoft.edgemac.helper'));
  assert.ok(!isOtherBrowser(CHROME) && !isOtherBrowser(WORD) && !isOtherBrowser(null));
});

test('the profile only holds the filter while the school uses it', () => {
  const build = site_filter => buildProfile({ teamId: 'TEAM123456', config: {
    server_url: 'https://classguard.example.org', enrollment_key: 'k', organization_name: 'Example', site_filter } });
  const off = build(false), on = build(true);
  for (const part of ['com.apple.webcontent-filter', 'com.apple.system-extension-policy', '<key>SiteFilter</key>', 'SITE FILTER']) assert.ok(!off.includes(part), part);
  assert.ok(off.includes('<key>OrganizationName</key>') && off.includes('org.classguard.mac.profile.loginitems'));
  assert.ok(on.includes('com.apple.webcontent-filter') && on.includes('<key>SiteFilter</key><true/>') && on.includes('<key>TEAM123456</key>'));
  const balanced = xml => (xml.match(/<dict>/g).length === xml.match(/<\/dict>/g).length);
  assert.ok(balanced(off) && balanced(on));
});

const tag = `F${Date.now()}`;
const KEY = 'd'.repeat(64);
const people = {};
let base, server, enrollment, previous;

async function mac(path, name, body = {}, key = KEY) {
  const res = await fetch(`${base}/mac-app/${path}`, {
    method: 'POST', headers: { 'X-ClassGuard-Key': enrollment, 'content-type': 'application/json', 'X-ClassGuard-Device-Key': key },
    body: JSON.stringify({ serial_number: `${tag}-${name}`, ...body }),
  });
  return { status: res.status, body: await res.json() };
}
const ask = async (name, host, app = SAFARI) => (await mac('site-filter', name, { host, app })).body;

before(async () => {
  if (!HAS_DB) return;
  await lockMacAppConfig(pool);
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/mac-app', require('../src/routes/macApp'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  ({ rows: [previous] } = await pool.query('SELECT site_filter, enrollment_key FROM mac_app_config'));
  enrollment = previous.enrollment_key;
  await pool.query('UPDATE mac_app_config SET site_filter = true');
  for (const [name, role] of [['kid', 'student'], ['watched', 'student'], ['staff', 'teacher']]) {
    ({ rows: [people[name]] } = await pool.query(
      'INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id, email', [`${name}.${tag}@example.test`.toLowerCase(), name, role]));
    await pool.query(`INSERT INTO integration_devices (source, external_id, serial_number, assigned_email) VALUES ('mosyle', $1, $1, $2)`,
      [`${tag}-${name.toUpperCase()}`, people[name].email]);
  }
  for (const name of ['KID', 'WATCHED', 'STAFF', 'NOBODY']) await mac('check-in', name, { site_filter_error: name === 'KID' ? 'Waiting for approval' : undefined });
  await redis.sadd('classguard:blocklist', `${tag.toLowerCase()}.test`);
});

after(async () => {
  if (!HAS_DB) return;
  await pool.query('UPDATE mac_app_config SET site_filter = $1', [previous.site_filter]);
  unlockMacAppConfig();
  await redis.srem('classguard:blocklist', `${tag.toLowerCase()}.test`);
  await pool.query('DELETE FROM mac_app_devices WHERE serial_number LIKE $1', [`${tag}%`]);
  await pool.query('DELETE FROM integration_devices WHERE external_id LIKE $1', [`${tag}%`]);
  await pool.query('UPDATE users SET is_active = false WHERE id = ANY($1)', [Object.values(people).map(p => p.id)]);
  server.closeAllConnections();
  server.close();
});

test('a student\'s Mac is filtered, and the block is logged once', options, async () => {
  const site = `www.${tag.toLowerCase()}.test`;
  const start = await redis.xinfo('STREAM', 'classguard:dns-log').then(i => i[i.indexOf('last-generated-id') + 1], () => '0');
  const hello = (await mac('site-filter', 'KID')).body;
  assert.equal(hello.on, true);
  assert.ok(hello.rev);
  const first = await ask('KID', site);
  assert.deepEqual([first.blocked, first.seconds, first.rev], [true, 60, hello.rev]);
  await ask('KID', site);
  assert.deepEqual((({ blocked, seconds }) => ({ blocked, seconds }))(await ask('KID', 'example.com')), { blocked: false, seconds: 300 });
  await new Promise(resolve => { setTimeout(resolve, 200); });
  const logged = (await redis.xrange('classguard:dns-log', start, '+')).map(([, f]) => f).filter(f => f.includes(site));
  assert.equal(logged.length, 1);
  assert.equal(logged[0][logged[0].indexOf('studentId') + 1], people.kid.id);

  const { rows: [row] } = await pool.query('SELECT site_filter_seen_at, site_filter_error FROM mac_app_devices WHERE serial_number = $1', [`${tag}-KID`]);
  assert.ok(row.site_filter_seen_at);
  assert.equal(row.site_filter_error, 'Waiting for approval');
});

test('an update can be asked for, and a new filter waits for the end of school', options, async () => {
  const macApp = require('../src/services/macApp');
  const serial = `${tag}-KID`;
  const release = { ...macApp.release };
  const report = (app_version, more) => mac('check-in', 'KID', { app_version, ...more });
  const offer = async () => (await fetch(`${base}/mac-app/update?serial=${serial}`)).json();
  const update = async (body, role = 'superadmin') => {
    const { sign } = require('jsonwebtoken');
    const { rows: [{ id }] } = await pool.query('INSERT INTO users (email, full_name, role) VALUES ($1, $1, $2) RETURNING id',
      [`${role}.${Math.random()}.${tag}@example.test`.toLowerCase(), role]);
    people[`${role}${id}`] = { id };
    return fetch(`${base}/mac-app/devices/update`, { method: 'POST', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${sign({ userId: id, role }, process.env.JWT_SECRET)}` } });
  };
  try {
    Object.assign(macApp.release, { version: '0.6.0' });
    assert.ok(['quiet', 'later'].includes((await report('0.5.0')).body.filter_update_time));
    assert.equal((await offer()).request, null);
    assert.equal((await update({ serial_numbers: [serial] }, 'teacher')).status, 403);
    assert.equal((await update({ serial_numbers: [] })).status, 400);
    await report('0.4.0');
    assert.deepEqual(await (await update({ serial_numbers: [serial] })).json(), { requested: 0 });
    await report('0.5.0');
    assert.deepEqual(await (await update({ serial_numbers: [serial] })).json(), { requested: 1 });
    const { version, request } = await offer();
    assert.equal(version, '0.6.0');
    assert.ok(request);
    assert.equal((await report('0.6.0', { filter_update: 'waiting' })).body.filter_update_time, 'now');
    await report('0.6.0', { filter_update: 'restart' });
    const saved = async () => (await pool.query('SELECT filter_update, filter_update_since FROM mac_app_devices WHERE serial_number = $1', [serial])).rows[0];
    const since = (await saved()).filter_update_since;
    await report('0.6.0', { filter_update: 'restart' });
    assert.deepEqual(await saved(), { filter_update: 'restart', filter_update_since: since });
    await report('0.6.0', { filter_update: 'nonsense' });
    assert.deepEqual(await saved(), { filter_update: null, filter_update_since: null });
    Object.assign(macApp.release, { version: '0.7.0' });
    assert.equal((await offer()).request, null, 'a request is for one version');
  } finally { Object.assign(macApp.release, release); }
});

test('school hours without a bell schedule', options, async () => {
  const { isSchoolTime, schoolHours } = require('../src/services/macAppUse');
  if ((await schoolHours(null)).length) return;
  const zone = await require('../src/services/schoolTime').getTimeZone();
  const at = (day, hour) => pool.query(`SELECT ($1::timestamp AT TIME ZONE $2) AS at`, [`${day} ${hour}`, zone]).then(r => r.rows[0].at);
  assert.equal(await isSchoolTime(null, await at('2027-01-05', '10:00')), true);
  assert.equal(await isSchoolTime(null, await at('2027-01-05', '17:00')), false);
  assert.equal(await isSchoolTime(null, await at('2027-01-03', '10:00')), false);
});

test('in passive mode nothing is blocked, and what would have been is logged', options, async () => {
  const site = `${tag.toLowerCase()}.test`;
  const start = await redis.xinfo('STREAM', 'classguard:dns-log').then(i => i[i.indexOf('last-generated-id') + 1], () => '0');
  const get = redis.get;
  redis.get = async (key) => (key === 'classguard:dry-run' ? '{"active":true,"passive":true}' : get.call(redis, key));
  const answer = await ask('WATCHED', site);
  redis.get = get;
  await require('../src/services/dryRun').currentState();
  assert.equal(answer.blocked, false);
  assert.equal((await ask('KID', site)).blocked, true);
  await new Promise(done => { setTimeout(done, 100); });
  const [entry] = (await redis.xrange('classguard:dns-log', `(${start}`, '+')).map(([, f]) => f).filter(f => f.includes(site) && f.includes(String(people.watched.id)));
  assert.ok(entry.includes('dry_run_blocked') && entry.includes('mac'));
});

test('never for staff without a policy, an unassigned Mac, or a Mac without its own key', options, async () => {
  const site = `${tag.toLowerCase()}.test`;
  assert.deepEqual(await ask('STAFF', site), { on: false });
  assert.deepEqual(await ask('NOBODY', site), { on: false });
  assert.equal((await mac('site-filter', 'KID', { host: site }, 'e'.repeat(64))).status, 403);
});

test('a Mac hears when the rules change or the filter is turned off', options, async () => {
  const { rev } = (await mac('site-filter', 'KID')).body;
  const { rows: [cls] } = await pool.query('INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [tag, people.staff.id]);
  await pool.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [cls.id, people.kid.id]);
  await pool.query(`INSERT INTO lesson_sessions (class_id, teacher_id, allowed_domains, is_active, restriction_mode) VALUES ($1, $2, '["lesson.test"]', true, 'focus')`, [cls.id, people.staff.id]);
  await require('../src/services/policyResolver').invalidatePolicy(people.kid.id);
  await new Promise(resolve => { setTimeout(resolve, 5100); });
  const during = await ask('KID', 'example.com');
  assert.notEqual(during.rev, rev);
  assert.equal(during.blocked, true);
  assert.equal((await ask('KID', 'example.com', CHROME)).blocked, false);
  await pool.query('DELETE FROM lesson_sessions WHERE class_id = $1', [cls.id]);
  await pool.query('DELETE FROM classes WHERE id = $1', [cls.id]);
  await pool.query('UPDATE mac_app_config SET site_filter = false');
  assert.deepEqual(await ask('KID', 'example.com'), { on: false });
});
