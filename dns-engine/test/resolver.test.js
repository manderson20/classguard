const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const { Packet } = require('dns2');

// The resolver with everything around it replaced.
const stub = (name, exports) => { require.cache[require.resolve(`../src/${name}`)] = { exports }; };
let student, policy, passive, listsDown, asked;
const none = async () => null;
stub('localRecords', { lookupLocal: none });
stub('policyCache', {
  getForwardZones: async () => [], getDevice: async () => student && { studentId: 's1' }, getPolicy: async () => student, getSubnetPolicy: none, getNetworkPolicy: async () => policy,
  getDryRunState: async () => ({ active: passive }), getGlobalAllowlist: async () => [], getOverrideForIp: async () => false,
  isTestDevice: async () => false, getDnsEngineSettings: async () => ({ blockPageIp: '10.0.0.5' }),
});
const list = (f) => async (d) => { if (listsDown) throw new Error('Connection is closed.'); return f(d); };
const onLists = { 'bad.example': ['everyone'], 'young.example': ['young'] };
stub('blocklistLoader', { isBlocked: async (d, ids = null) => { if (listsDown) throw new Error('Connection is closed.'); return !!onLists[d] && (!ids || ids.some(id => onLists[d].includes(id))); }, getDomainsToCheck: () => [] });
stub('categoryLookup', { getCategoryForDomain: list(d => (d === 'play.example' ? 'games' : null)) });
stub('cache', { get: none, set: none });
stub('logger', { logQuery: () => {} });
stub('upstream', { resolve: async (d) => { asked.push(d); return { answers: [{ address: '192.0.2.1' }], header: { rcode: 0 } }; } });
require.cache[require.resolve('../src/redis')] = { exports: {} };
const { resolveQuery } = require('../src/resolver');
const ask = (name) => resolveQuery(name, 1, '10.0.0.9');

beforeEach(() => { student = null; policy = { mode: 'standard', resolvedDenyDomains: ['games.example'] }; passive = false; listsDown = false; asked = []; });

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

test('a class keeps its blocked sites and categories while the lists are away', async () => {
  student = { mode: 'standard', lessonDenyDomains: ['video.example'], lessonBlockedCategories: ['games'] };
  for (const site of ['good.example', 'play.example']) await ask(site);
  listsDown = true;
  assert.equal((await ask('good.example')).action, 'allowed');
  assert.equal((await ask('play.example')).blockReason, 'lesson_mode');
  assert.equal((await ask('video.example')).blockReason, 'lesson_mode');
});

test('a policy with its own blocklists only follows those, and counts a site as listed when it can\'t look', async () => {
  policy = { mode: 'standard', blocklistIds: ['everyone'] };
  assert.equal((await ask('bad.example')).blockReason, 'blocklist');
  assert.equal((await ask('young.example')).action, 'allowed');
  listsDown = true;
  assert.equal((await ask('young.example')).blockReason, 'blocklist');
});
