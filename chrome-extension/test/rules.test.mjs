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

test('"Block by default" opens only the allow list, the server and private addresses', () => {
  const allowOnly = { mode: 'standard', defaultAction: 'block', resolvedAllowDomains: ['ok.example'] };
  const rules = buildRules(allowOnly, [], 'classguard.example');
  const all = rules.filter(r => r.id === 1 || r.id === 2);
  assert.deepEqual(all.map(r => r.condition.resourceTypes), [['main_frame'], ['sub_frame']]);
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
  assert.ok(rules.every(r => !r.condition.requestDomains?.includes('example.org') || r.id === 20000 || r.priority < 20));
});
