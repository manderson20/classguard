// Automatic site check and Site Review. The scoring tests need nothing; the
// last ones use the migrated test database and Redis that CI provides.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { decide, termsFor } = require('../src/services/siteCheck');
const { suggestFromName, suggestFromPage } = require('../src/services/siteSuggest');
const { lookupSite } = require('../src/services/siteLookup');

const BLOCKED = ['adult', 'violence', 'weapons', 'gambling', 'drugs_alcohol', 'hate_speech', 'phishing', 'malware', 'self_harm'];
const check = (host, { title = '', description = '', categories = BLOCKED, ...rest } = {}) => decide({
  host, categories, terms: termsFor(categories), address: suggestFromName(host),
  home: title ? { title, ...suggestFromPage({ title, description }) } : null, ...rest,
});
const casinoPage = { title: 'Lucky Spin', head: ['casino'], body: ['free spins', 'welcome bonus', 'slots', 'roulette'] };

test('blocks when the address or home page is clear', () => {
  assert.deepEqual([check('freepornhd.example').status, check('freepornhd.example').slug], ['blocked', 'adult']);
  const r = check('luckyspin.example', { title: 'Online casino, slots and poker', description: 'Play roulette' });
  assert.deepEqual([r.status, r.slug], ['blocked', 'gambling']);
  assert.match(r.reasons[0], /Home page mentions/);
});

test('leaves ordinary sites alone', () => {
  for (const [host, title] of [['sunnybakery.example', 'Sunny Bakery'], ['oakridge-news.example', 'Oak Ridge News'], ['essex.example', 'Visit Essex']]) {
    assert.equal(check(host, { title }).status, 'clear', host);
  }
});

test('what only a student’s device reports goes to a person, at any setting', () => {
  for (const level of ['careful', 'balanced', 'strict']) {
    const r = check('luckyspin.example', { page: casinoPage, links: { gambling: 12 }, level });
    assert.equal(r.status, 'review', level);
  }
  assert.equal(check('example.com', { page: { rating: 'RTA-5042-1996-1400-1577-RTA' } }).status, 'blocked');
  assert.equal(check('example.com', { page: { rating: 'general' } }).status, 'clear');
});

test('help, news and learning sites go to a person', () => {
  assert.equal(check('pornaddictionhelp.example').status, 'review');
  assert.equal(check('casinowatch.example', { title: 'Casino, slots and poker news' , home: { ...suggestFromPage({ title: 'Casino, slots and poker news' }), caution: true } }).status, 'review');
  const r = check('mathgames.example', { categories: ['gaming'], title: 'Games and puzzles for students' });
  assert.equal(r.status, 'review');
});

test('self-harm and copied sign-in pages are never blocked without a person', () => {
  const r = check('example.com', { page: { title: 'x', head: ['suicide methods'], body: ['pro ana', 'thinspo', 'painless death'] }, level: 'strict' });
  assert.deepEqual([r.status, r.slug], ['review', 'self_harm']);
  const p = check('acct-check.example', { page: { title: 'Sign in to Microsoft', password: true } });
  assert.deepEqual([p.status, p.slug], ['review', 'phishing']);
});

test('milder categories need the address and home page to agree', () => {
  const opts = { categories: ['gaming'], title: 'Unblocked games and arcade' };
  assert.equal(check('funzone.example', opts).status, 'review');
  assert.equal(check('unblocked-arcade.example', opts).status, 'blocked');
});

test('only looks for categories the policy blocks, and the setting moves the line', () => {
  assert.equal(check('bestcasino.example', { categories: ['adult'] }).status, 'clear');
  assert.equal(check('bestcasino.example').status, 'review');
  assert.equal(check('bestcasino.example', { level: 'strict' }).status, 'blocked');
  assert.equal(check('freepornhd.example', { level: 'careful' }).status, 'review');
  assert.equal(check('freepornhd.example', { reviewOnly: true }).status, 'review');
});

test('reads the adult label and cautious wording from a home page', async () => {
  const { Readable } = require('node:stream');
  const page = html => ({
    resolve: async () => '8.8.8.8',
    get: async () => Object.assign(Readable.from([Buffer.from(html)]), { statusCode: 200, complete: true, headers: { 'content-type': 'text/html' } }),
  });
  const adult = await lookupSite('example.com', page('<title>Hi</title><meta name="rating" content="RTA-5042-1996-1400-1577-RTA">'));
  assert.deepEqual([adult.slug, adult.labelled], ['adult', true]);
  const clinic = await lookupSite('example.com', page('<title>Cannabis addiction treatment</title>'));
  assert.equal(clinic.caution, true);
});

test('blocks, reviews, and keeps a person’s decision', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const siteReview = require('../src/services/siteReview');
  const { resolvePolicy } = require('../src/services/policyResolver');
  const { getCategoryForDomain } = require('../src/services/categoryLookup');
  const tag = Date.now().toString(36);
  const { rows: [student] } = await query(
    `INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, 'Site Test', 'student') RETURNING id`, [`site-${tag}`, `site-${tag}@students.example`]);
  const studentId = student.id;
  let id;
  const visit = async (host) => {
    const reply = await siteReview.onVisit({ studentId, hostname: host, category: await getCategoryForDomain(host) });
    id = reply.check?.id || id;
    return reply;
  };
  const run = (page = {}, lookup = async () => ({ note: 'x' })) => siteReview.checkSite({ studentId, id, page, lookup });
  const bad = `freeporn-${tag}.example`, unsure = `luckyspin-${tag}.example`, fine = `bakery-${tag}.example`;
  try {
    // Never checked: services schools rely on
    assert.deepEqual(await visit('docs.google.com'), {});

    // Only the device that was asked can answer
    await assert.rejects(run(), { status: 409 });
    const asked = await visit(`www.${bad}`);
    assert.equal(asked.check.host, bad);
    assert.ok(asked.check.terms.includes('casino'));
    await assert.rejects(siteReview.checkSite({ studentId: 'someone-else', id }), { status: 409 });
    assert.deepEqual(await visit(bad), {}, 'another device isn’t asked at the same time');
    assert.equal((await run()).action, 'block');
    assert.equal(await getCategoryForDomain(bad), 'adult');
    assert.deepEqual((await visit(bad)).block, { host: bad });
    assert.ok((await resolvePolicy(studentId)).resolvedDenyDomains.includes(bad));

    // Allowing it opens it again, and it isn't checked again
    const { results } = await siteReview.list({ status: 'blocked' });
    const row = results.find(r => r.host === bad);
    assert.equal(row.student_name, undefined, 'the student is hidden without the Screenshots permission');
    assert.deepEqual(await siteReview.review(row.id, { action: 'allow', userId: studentId }), { host: bad, still_listed_as: null });
    assert.equal(await getCategoryForDomain(bad), null);
    assert.deepEqual(await visit(bad), {});

    // Not sure: a picture is asked for until there is one
    await visit(unsure);
    assert.equal((await run(casinoPage)).action, 'review');
    assert.equal((await visit(unsure)).screenshot.slug, 'gambling');
    const { rows: [shot] } = await query(
      `INSERT INTO screenshots (student_id, url, trigger, file_path) VALUES ($1, $2, 'risky_category', 'none.png') RETURNING id`, [studentId, `https://${unsure}/`]);
    assert.equal(await siteReview.attachScreenshot({ host: unsure, url: 'https://other.example/', screenshotId: shot.id }), null);
    assert.equal(await siteReview.attachScreenshot({ host: unsure, url: `https://${unsure}/`, screenshotId: shot.id }), 'gambling');
    assert.deepEqual(await visit(unsure), {});
    const waiting = (await siteReview.list({ withStudents: true })).results.find(r => r.host === unsure);
    assert.equal(waiting.screenshot_id, shot.id);
    await assert.rejects(siteReview.review(waiting.id, { action: 'block', category: 'news', userId: studentId }), { status: 400 });
    await siteReview.review(waiting.id, { action: 'block', category: 'gambling', userId: studentId });
    assert.equal(await getCategoryForDomain(unsure), 'gambling');
    assert.deepEqual((await visit(unsure)).block, { host: unsure });

    // Dry run mode blocks nothing
    await redis.set('classguard:dry-run', '{}', 'EX', 30);
    assert.deepEqual(await visit(unsure), {});
    await redis.del('classguard:dry-run');

    // Fine sites hold no student and aren't checked again
    await visit(fine);
    assert.equal((await run({ title: 'Bakery' })).action, 'none');
    const { rows: [clear] } = await query('SELECT status, student_id FROM site_reviews WHERE host = $1', [fine]);
    assert.deepEqual(clear, { status: 'clear', student_id: null });
    assert.deepEqual(await visit(fine), {});

    // Turned off
    await siteReview.saveSettings({ enabled: false, level: 'balanced' });
    assert.deepEqual(await visit(`other-${tag}.example`), { off: true });
  } finally {
    await redis.del('classguard:dry-run');
    await siteReview.saveSettings({ enabled: true, level: 'balanced' });
    await query('DELETE FROM site_reviews WHERE host LIKE $1', [`%${tag}%`]);
    await query('DELETE FROM domain_categories WHERE domain LIKE $1', [`%${tag}%`]);
    await query('DELETE FROM users WHERE id = $1', [studentId]);
  }
});
