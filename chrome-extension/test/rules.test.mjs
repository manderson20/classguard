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
