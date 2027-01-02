// Which sites the server is asked about as a page opens, and which of the blocked
// ones are remembered, during a class and in Passive Mode (no browser).
import test   from 'node:test';
import assert from 'node:assert/strict';

const area = () => {
  let data = {};
  return {
    get: async key => (key in data ? { [key]: data[key] } : {}),
    set: async (items) => { Object.assign(data, items); },
    remove: async (keys) => { for (const k of [keys].flat()) delete data[k]; },
    clear: () => { data = {}; },
  };
};
const went = [];
globalThis.chrome = {
  runtime: { id: 'abcdefghijklmnopabcdefghijklmnop', getURL: p => `chrome-extension://x${p}` },
  storage: { local: area(), session: area(), managed: area() },
  tabs: { get: async () => ({ url: `https://${now}/` }), update: async (_, { url }) => { went.push(url); } },
};
globalThis.__BACKEND_URL__ = 'https://classguard.example';
let now = '', answers = {}, asked = [];
let sent = '';
globalThis.fetch = async (_, { body }) => {
  sent = JSON.parse(body).url;
  const host = new URL(JSON.parse(body).url).hostname;
  asked.push(host);
  if (answers[host] === 'busy') return new Response('{}', { status: 429 });
  if (answers[host] === 'down') throw new TypeError('Failed to fetch');
  return new Response(JSON.stringify(answers[host] || { blocked: false, seconds: 300 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const { blockedSites, checkOpening, forgetIfChanged } = await import('../src/lib/siteLists.js');

const open = async (host, policy) => {
  now = host; asked = []; went.length = 0;
  await checkOpening({ tabId: 1, url: `https://${host}/` }, policy, async () => {});
  return went[0]?.match(/reason=([a-z]+)/)[1] || (asked.length ? 'asked' : 'not asked');
};
const reset = () => { chrome.storage.local.clear(); chrome.storage.session.clear(); answers = {}; };

test('a class that only allows some sites: only its own sites are asked about', async () => {
  reset();
  const policy = { mode: 'lesson', resolvedAllowDomains: ['site.example', 'always.example'], schoolAllowDomains: ['always.example'] };
  answers['games.site.example'] = { blocked: true, byTeacher: false, seconds: 0 };
  assert.deepEqual([await open('other.example', policy), await open('always.example', policy), await open('docs.site.example', policy)], ['not asked', 'not asked', 'asked']);
  assert.equal(await open('docs.site.example', policy), 'not asked', 'remembered for a few minutes');
  assert.equal(await open('games.site.example', policy), 'policy');
  assert.deepEqual(await blockedSites(policy), { school: ['games.site.example'], teacher: [] });
  assert.deepEqual(await blockedSites({ ...policy, dryRun: true }), { school: [], teacher: [] });
  assert.equal(await open('docs.site.example', { ...policy, dryRun: true }), 'not asked', 'Passive Mode');
});

test('a class that blocks kinds of sites: also what the school allows, and in Passive Mode', async () => {
  const policy = { mode: 'standard', resolvedAllowDomains: ['video.example'], lessonBlockedCategories: ['streaming'], lessonSessionId: 'a' };
  for (const dryRun of [false, true]) {
    reset();
    answers['video.example'] = { blocked: true, byTeacher: true, seconds: 0 };
    assert.equal(await open('video.example', { ...policy, dryRun }), 'lesson');
    assert.deepEqual(await blockedSites({ ...policy, dryRun }), { school: [], teacher: ['video.example'] });
    assert.equal(await open('video.example', { ...policy, dryRun }), 'not asked', 'a rule stops it by then');
  }
  const allowed = { ...policy, lessonAllowDomains: ['video.example'] };
  await forgetIfChanged(policy, allowed);
  answers = {};
  assert.equal(await open('video.example', allowed), 'asked', 'the teacher let it through');
  await forgetIfChanged(allowed, policy);
  const after = { mode: 'standard', resolvedAllowDomains: ['video.example'] };
  assert.deepEqual((await blockedSites(after)).teacher, []);
  await chrome.storage.local.set({ cg_blocked_in_class: ['video.example'] });
  await forgetIfChanged(policy, after);
  assert.deepEqual((await blockedSites(policy)).teacher, [], 'forgotten when class ends');
  assert.equal(await open('video.example', after), 'not asked');
});

test('too many sites at once: a page waits, and nothing is remembered as blocked', async () => {
  reset();
  const policy = { mode: 'standard', resolvedAllowDomains: [] };
  answers['new.example'] = 'busy';
  assert.equal(await open('new.example', policy), 'wait');
  assert.deepEqual(await blockedSites(policy), { school: [], teacher: [] });
  delete answers['new.example'];
  assert.equal(await open('new.example', policy), 'asked', 'opens once the server answers');
  answers['other.example'] = 'down';
  await assert.rejects(open('other.example', policy));
  assert.equal(went.length, 0, 'no server: it opens');
});

test('policies that inherit: what a lower level allows is asked about, what the district allows is not', async () => {
  reset();
  const policy = { mode: 'standard', closest: true, resolvedAllowDomains: ['district.example', 'school.example'], final: { allow: ['district.example'] } };
  assert.deepEqual([await open('district.example', policy), await open('school.example', policy)], ['not asked', 'asked']);
  answers['bad.school.example'] = { blocked: true, seconds: 0 };
  const pages = { ...policy, resolvedUrlRules: [{ pattern: 'school.example/ok', rule_type: 'allow', priority: 14 }] };
  assert.equal(await open('bad.school.example', pages), 'policy');
  assert.equal(await open('bad.school.example', pages), 'policy', 'an allowed page can outrank the rule, so it is asked again');
});

test('policies that inherit: a part the district closes of a site it allows is asked about', async () => {
  reset();
  const policy = { mode: 'standard', closest: true, resolvedAllowDomains: ['hole.example'], final: { allow: ['hole.example', 'open.sub.hole.example'], deny: ['sub.hole.example'] },
    resolvedUrlRules: [{ pattern: '||hole.example/', rule_type: 'allow', priority: 1307 }] };
  answers['sub.hole.example'] = answers['deep.sub.hole.example'] = { blocked: true, seconds: 0 };
  const result = [];
  for (const host of ['sub.hole.example', 'deep.sub.hole.example', 'hole.example', 'open.sub.hole.example']) result.push(await open(host, policy));
  assert.deepEqual(result, ['policy', 'policy', 'not asked', 'not asked']);
});

test('staff: the server hears which website, never which page', async () => {
  reset();
  now = 'news.example';
  const page = { tabId: 1, url: 'https://news.example/private/page?q=words' };
  await checkOpening(page, { mode: 'open', staff: true }, async () => {});
  await checkOpening(page, { mode: 'standard', staff: true }, async () => {});
  assert.equal(sent, 'https://news.example/');
  await checkOpening({ ...page, url: 'https://other.example/a' }, { mode: 'standard' }, async () => {});
  assert.equal(sent, 'https://other.example/a', 'for students page rules need the whole address');
});
