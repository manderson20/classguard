// Unit tests for the declarativeNetRequest rule set (no browser).
// Run: npm test (node --test)
import test   from 'node:test';
import assert from 'node:assert/strict';

globalThis.chrome = { runtime: { id: 'abcdefghijklmnopabcdefghijklmnop' } };
const { buildRules } = await import('../src/lib/rules.js');

const policies = {
  standard:    { mode: 'standard', resolvedDenyDomains: ['example.org'], block_direct_ip: true,
                 resolvedUrlRules: [{ pattern: '||example.org/a', rule_type: 'deny' }] },
  lesson:      { mode: 'lesson', resolvedAllowDomains: ['khanacademy.org'] },
  penalty_box: { mode: 'penalty_box' },
  lockdown:    { mode: 'lockdown', lockdownTargetUrl: 'https://docs.google.com/forms/d/x/viewform' },
};

for (const [mode, policy] of Object.entries(policies)) {
  test(`${mode}: the extension's own requests outrank every other rule`, () => {
    const rules = buildRules(policy, ['override.example.org']);
    const self  = rules.find(r => r.condition.initiatorDomains?.includes(chrome.runtime.id));
    assert.equal(self.action.type, 'allow');
    assert.ok(!self.condition.resourceTypes.includes('main_frame'));
    assert.ok(self.condition.resourceTypes.includes('xmlhttprequest'));
    assert.ok(self.condition.resourceTypes.includes('websocket'));
    assert.ok(rules.every(r => r === self || r.priority < self.priority));
    assert.equal(new Set(rules.map(r => r.id)).size, rules.length);
  });
}

test('the Google account limit applies in every mode, above every allow rule', () => {
  chrome.declarativeNetRequest = { ResourceType: { MAIN_FRAME: 'main_frame', PING: 'ping' } };
  for (const [mode, policy] of Object.entries(policies)) {
    const rules = buildRules({ ...policy, googleAccountDomains: ['a.example', 'b.a.example'] }, ['google.com']);
    const rule  = rules.find(r => r.id === 3010);
    assert.equal(rule.action.requestHeaders[0].value, 'a.example,b.a.example,gserviceaccounts.com', mode);
    const self = rules.find(r => r.condition.initiatorDomains);
    assert.ok(rules.every(r => r === self || r.action.type !== 'allow' || r.priority < rule.priority), mode);
    assert.ok(!buildRules({ ...policy, googleAccountDomains: [] }).some(r => r.id === 3010));
    assert.ok(!buildRules(policy).some(r => r.id === 3010));
  }
});

// What Chrome does with a page: the highest priority wins, and at the same
// priority an allow rule beats a block.
function decide(policy, url, codes) {
  const { hostname } = new URL(url);
  const on = list => list.some(d => hostname === d || hostname.endsWith(`.${d}`));
  const hits = buildRules(policy, codes).filter(({ condition: c }) => c.resourceTypes.includes('main_frame') && !c.initiatorDomains
    && !on(c.excludedRequestDomains || []) && (c.requestDomains ? on(c.requestDomains) : (c.regexFilter && !c.requestDomains) || c.urlFilter === '|http' || (c.urlFilter && url.includes(c.urlFilter.replace('||', '')))));
  hits.sort((a, b) => b.priority - a.priority || (a.action.type === 'allow' ? -1 : 1));
  const { action } = hits[0] || { action: { type: 'allow' } };
  return action.type === 'allow' ? 'open' : (action.redirect.extensionPath || action.redirect.regexSubstitution).match(/reason=([a-z-]+)/)[1];
}

test('in a class that only allows some sites, the school\'s blocks still win', () => {
  const policy = {
    mode: 'lesson', resolvedAllowDomains: ['google.example', 'math.games.example', 'always.example'],
    lessonSchoolBlocked: ['games.example'], resolvedDenyDomains: ['mail.google.example', 'always.example'],
    schoolAllowDomains: ['always.example'], resolvedUrlRules: [{ pattern: '||google.example/bad', rule_type: 'deny' }, { pattern: '||other.example/x', rule_type: 'allow' }],
  };
  const expected = {
    'https://docs.google.example/': 'open', 'https://mail.google.example/': 'policy', 'https://google.example/bad': 'policy',
    'https://games.example/': 'policy', 'https://math.games.example/': 'open', 'https://always.example/': 'open',
    'https://other.example/x': 'lesson',
  };
  for (const [url, result] of Object.entries(expected)) assert.equal(decide(policy, url), result, url);
  const ids = buildRules(policy).map(r => r.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('in a class that blocks some sites, they close whatever the school allows', () => {
  const policy = {
    mode: 'standard', lessonDenyDomains: ['video.example'], resolvedAllowDomains: ['video.example', 'news.example'], resolvedDenyDomains: ['bad.example'],
    resolvedUrlRules: [{ pattern: '||video.example/ok', rule_type: 'allow' }],
  };
  const expected = { 'https://www.video.example/ok': 'lesson', 'https://video.example/ok': 'lesson', 'https://news.example/': 'open', 'https://bad.example/': 'policy', 'https://x.example/': 'open' };
  for (const [url, result] of Object.entries(expected)) assert.equal(decide(policy, url), result, url);
});

test('"Block by default" opens only the allow list, the server and private addresses', () => {
  const allowOnly = { mode: 'standard', defaultAction: 'block', resolvedAllowDomains: ['ok.example'] };
  const rules = buildRules(allowOnly, [], ['classguard.example']);
  const all = rules.filter(r => r.id === 1 || r.id === 2);
  assert.deepEqual(all.map(r => r.condition.resourceTypes), [['main_frame'], ['sub_frame', 'object']]);
  const allow = rules.find(r => r.id === 2000);
  assert.deepEqual(allow.condition.requestDomains, ['ok.example', 'classguard.example']);
  assert.ok(all.every(r => r.priority < allow.priority && r.priority < rules.find(x => x.id === 10).priority));
  for (const policy of [{ ...allowOnly, defaultAction: 'allow' }, { ...allowOnly, mode: 'open' }]) {
    assert.ok(!buildRules(policy).some(r => r.id === 1), policy.mode);
  }
});

test('the block page is told which address was blocked', () => {
  for (const policy of Object.values(policies)) {
    for (const r of buildRules(policy).filter(x => x.action.redirect?.regexSubstitution && x.id < 2000)) {
      assert.match(r.action.redirect.regexSubstitution, /blocked\.html\?reason=[a-z-]+#\\0$/);
      assert.ok(r.condition.regexFilter && !r.condition.urlFilter);
    }
  }
});

test('a code opens what the policy blocks, but nothing in a lesson, the Penalty Box or a locked test', () => {
  for (const [mode, policy] of Object.entries(policies)) {
    const rule = buildRules(policy, ['example.org']).find(r => r.id === 20000);
    assert.equal(!!rule, mode === 'standard', mode);
  }
  const rules = buildRules(policies.standard, ['example.org']);
  assert.ok(rules.every(r => !r.condition.requestDomains?.some(d => d === 'example.org') || r.id === 20000 || r.priority < 16));
});

test('a code opens nothing that the teacher blocks for the class', () => {
  const rules = buildRules({ ...policies.standard, lessonDenyDomains: ['example.org'] }, ['example.org']);
  const code  = rules.find(r => r.id === 20000);
  assert.ok(rules.filter(r => r.id >= 3900 && r.id < 4000).every(r => r.priority > code.priority));
});

test('a blocked site can\'t be shown inside another page in any way', () => {
  for (const mode of ['standard', 'lesson', 'penalty_box', 'lockdown']) {
    const blocks = buildRules(policies[mode]).filter(r => r.action.type === 'block' && !r.condition.urlFilter?.startsWith('||'));
    assert.ok(blocks.length && blocks.every(r => r.condition.resourceTypes.includes('object')), mode);
  }
  const listed = buildRules({ mode: 'standard', defaultAction: 'block' });
  assert.deepEqual(listed.find(r => r.id === 2).condition.resourceTypes, ['sub_frame', 'object']);
});

test('a site the teacher let through opens in a class that blocks, unless the school blocks it', () => {
  const policy = { mode: 'standard', lessonDenyDomains: ['video.example'], lessonAllowDomains: ['lab.video.example', 'bad.example'], resolvedAllowDomains: [], resolvedDenyDomains: ['bad.example'] };
  const expected = { 'https://lab.video.example/': 'open', 'https://video.example/': 'lesson', 'https://bad.example/': 'policy' };
  for (const [url, result] of Object.entries(expected)) assert.equal(decide(policy, url), result, url);
});

// Policies that inherit by level. The same answers as siteRule() on the server.
test('the most exact address wins when policies inherit by level, in a class too', async () => {
  const { createRequire } = await import('node:module');
  const { siteRule } = createRequire(import.meta.url)('../../backend/src/services/siteRules.js');
  const policy = {
    mode: 'standard', closest: true, resolvedAllowDomains: ['google.com', 'x.sites.google.com', 'both.com', 'fine.org'],
    resolvedDenyDomains: ['sites.google.com', 'bad.x.sites.google.com', 'both.com', 'www.both.com', 'fun.org'],
    resolvedUrlRules: [{ pattern: '||fun.org/ok', rule_type: 'allow', priority: 1303 }, { pattern: '||fun.org/ok/no', rule_type: 'deny', priority: 1304 }, { pattern: '||fine.org/no', rule_type: 'deny', priority: 1500 }],
  };
  const lesson = { ...policy, mode: 'lesson', schoolAllowDomains: policy.resolvedAllowDomains, resolvedAllowDomains: [...policy.resolvedAllowDomains, 'sites.google.com', 'fun.org'] };
  for (const host of ['google.com', 'docs.google.com', 'sites.google.com', 'a.sites.google.com', 'x.sites.google.com', 'bad.x.sites.google.com', 'both.com', 'www.both.com', 'fine.org', 'fun.org']) {
    const blocked = siteRule(host, policy) === 'deny' ? 'policy' : 'open';
    for (const p of [policy, lesson]) assert.equal(decide(p, `https://${host}/`), blocked, `${p.mode} ${host}`);
  }
  assert.equal(decide(policy, 'https://fun.org/ok'), 'open');
  assert.equal(decide(policy, 'https://fun.org/ok/no'), 'policy');
  assert.equal(decide(policy, 'https://fine.org/no'), 'policy');
  assert.equal(decide(policy, 'https://fine.org/no', ['fine.org']), 'open', 'an override code');
  assert.equal(decide({ ...policy, lessonDenyDomains: ['google.com'] }, 'https://google.com/'), 'lesson');
  const rules = buildRules(policy, ['fun.org']);
  assert.equal(new Set(rules.map(r => r.id)).size, rules.length);
});

test('a video in the open ClassPulse lesson plays inside ClassGuard only', () => {
  const pulseVideos = [{ kind: 'youtube', id: 'abcdefghijk' }, { kind: 'vimeo', id: '12345678' }];
  const from = (policy, hosts = ['classguard.example.org']) => buildRules({ ...policy, pulseVideos }, [], hosts).filter(r => r.id >= 3100 && r.id < 3200);
  for (const policy of [policies.standard, policies.lesson, { ...policies.standard, lessonDenyDomains: ['youtube-nocookie.com'] }]) {
    const rules = from(policy);
    assert.equal(rules.length, 5);
    assert.ok(rules.every(r => r.action.type === 'allow' && r.condition.initiatorDomains.length && !r.condition.resourceTypes.includes('main_frame')));
    const all = buildRules({ ...policy, pulseVideos }, [], ['classguard.example.org']);
    assert.equal(new Set(all.map(r => r.id)).size, all.length);
    const blocks = all.filter(r => r.action.type !== 'allow' && r.condition.requestDomains?.some(d => d === 'youtube-nocookie.com'));
    assert.ok(blocks.every(r => r.priority <= rules[0].priority));
  }
  for (const mode of ['lockdown', 'penalty_box']) assert.deepEqual(from(policies[mode]), []);
  assert.deepEqual(from(policies.lesson, []), []);
  assert.equal(from({ ...policies.lesson, youtubeBlockVideos: ['abcdefghijk'] }).length, 2);
  assert.equal(from({ ...policies.standard, resolvedUrlRules: [{ pattern: '||player.vimeo.com/video*', rule_type: 'deny' }] }).length, 3);
});
