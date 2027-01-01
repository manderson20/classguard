const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const { Packet } = require('dns2');

// The resolver with everything around it replaced.
const stub = (name, exports) => { require.cache[require.resolve(`../src/${name}`)] = { exports }; };
let policy, passive, listsDown, asked;
const none = async () => null;
stub('localRecords', { lookupLocal: none });
stub('policyCache', {
  getForwardZones: async () => [], getDevice: none, getSubnetPolicy: none, getNetworkPolicy: async () => policy,
  getDryRunState: async () => ({ active: passive }), getGlobalAllowlist: async () => [], getOverrideForIp: async () => false,
  isTestDevice: async () => false, getDnsEngineSettings: async () => ({ blockPageIp: '10.0.0.5' }),
});
const list = (f) => async (d) => { if (listsDown) throw new Error('Connection is closed.'); return f(d); };
stub('blocklistLoader', { isBlocked: list(d => d === 'bad.example'), getDomainsToCheck: () => [] });
stub('categoryLookup', { getCategoryForDomain: list(() => null) });
stub('cache', { get: none, set: none });
stub('logger', { logQuery: () => {} });
stub('upstream', { resolve: async (d) => { asked.push(d); return { answers: [{ address: '192.0.2.1' }], header: { rcode: 0 } }; } });
require.cache[require.resolve('../src/redis')] = { exports: {} };
const { resolveQuery } = require('../src/resolver');
const ask = (name) => resolveQuery(name, 1, '10.0.0.9');

beforeEach(() => { policy = { mode: 'standard', resolvedDenyDomains: ['games.example'] }; passive = false; listsDown = false; asked = []; });

test('while the lists are away, sites are treated as they were last time', async () => {
  for (const site of ['good.example', 'bad.example']) await ask(site);
  listsDown = true;
  assert.equal((await ask('good.example')).action, 'allowed');
  assert.equal((await ask('bad.example')).action, 'blocked');
  assert.equal((await ask('games.example')).action, 'blocked');
});

test("a site that can't be checked sends the device to its next DNS server", async () => {
  listsDown = true;
  const result = await ask('new.example');
  assert.equal(result.rcode, Packet.RCODE.SERVFAIL);
  assert.deepEqual([result.answers, asked], [[], []]);
});

test('the same without any policy, but never in Passive Mode', async () => {
  policy = null;
  assert.equal((await ask('good.example')).rcode, Packet.RCODE.SERVFAIL);
  passive = true; listsDown = true;
  assert.equal((await ask('good.example')).answers.length, 1);
  assert.equal((await ask('other.example')).answers.length, 1);
});
