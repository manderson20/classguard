const { test, beforeEach } = require('node:test');
const assert = require('node:assert');

const store = new Map();
let redisDown = false;
const guard = (f) => async (...a) => { if (redisDown) throw new Error('Connection is closed.'); return f(...a); };
require.cache[require.resolve('../src/redis')] = { exports: {
  get: guard((k) => store.get(k) ?? null),
  set: guard((k, v) => { store.set(k, v); }),
  mget: guard((keys) => keys.map(k => store.get(k) ?? null)),
} };
let backend; // what the backend answers, or null while it's down
require.cache[require.resolve('axios')] = { exports: {
  get: async () => { if (!backend) throw new Error('connect ECONNREFUSED'); return { data: backend }; },
} };

const SETTINGS = 'classguard:dns-engine-settings', ZONES = 'classguard:forward-zones';
function fresh() {
  delete require.cache[require.resolve('../src/policyCache')];
  delete require.cache[require.resolve('../src/memory')];
  return require('../src/policyCache');
}
beforeEach(() => { store.clear(); backend = null; redisDown = false; });

test('keeps the saved upstream servers while the backend is down', async () => {
  const cache = fresh();
  backend = { upstream_ipv4: '10.0.0.1, 10.0.0.2' };
  assert.deepEqual((await cache.getDnsEngineSettings()).upstreamIpv4, ['10.0.0.1', '10.0.0.2']);

  backend = null;
  store.delete(SETTINGS); // expired
  assert.deepEqual((await cache.getDnsEngineSettings()).upstreamIpv4, ['10.0.0.1', '10.0.0.2']);

  store.delete(SETTINGS);
  assert.deepEqual((await fresh().getDnsEngineSettings()).upstreamIpv4, ['10.0.0.1', '10.0.0.2'], 'also after a restart');
});

test('a default used because the backend never answered is not remembered', async () => {
  const cache = fresh();
  assert.ok((await cache.getDnsEngineSettings()).upstreamIpv4.length);
  store.delete(SETTINGS);
  backend = { upstream_ipv4: '10.0.0.1' };
  assert.deepEqual((await cache.getDnsEngineSettings()).upstreamIpv4, ['10.0.0.1']);
  assert.ok(!store.get(`${SETTINGS}:last`).includes('8.8.8.8'));
});

test('forward zones list every server in order, and survive the backend being down', async () => {
  const cache = fresh();
  backend = [
    { domain: 'School.Local', forward_to: '10.0.0.10', forward_to_backup: ['10.0.0.11'], is_active: true },
    { domain: 'off.local', forward_to: '10.0.0.12', forward_to_backup: [], is_active: false },
  ];
  const zones = [{ domain: 'school.local', forwardTo: ['10.0.0.10', '10.0.0.11'] }];
  assert.deepEqual(await cache.getForwardZones(), zones);
  backend = null;
  store.delete(ZONES);
  assert.deepEqual(await cache.getForwardZones(), zones);
});

const NETWORK = 'classguard:dns:network-policy';
const floor = { mode: 'standard', resolvedDenyDomains: ['games.example'] };

test("the network's policy stays while the backend is down, also after a restart", async () => {
  const cache = fresh();
  backend = floor;
  await cache.getNetworkPolicy();
  backend = null;
  store.delete(NETWORK);
  assert.deepEqual(await cache.getNetworkPolicy(), floor);
  store.delete(NETWORK);
  assert.deepEqual(await fresh().getNetworkPolicy(), floor);

  backend = { ...floor, resolvedDenyDomains: [] };
  assert.deepEqual(await fresh().getNetworkPolicy(), backend, 'a change counts once the backend is back');
});

test('without any policy yet, it says so', async () => {
  assert.equal(await fresh().getNetworkPolicy(), null);
});

test('policies stay while Redis is down', async () => {
  const cache = fresh();
  backend = floor;
  await cache.getNetworkPolicy();
  redisDown = true;
  backend = null;
  assert.deepEqual(await cache.getNetworkPolicy(), floor);
});

test('a student stays in a lesson while the backend or Redis is down', async () => {
  const cache = fresh();
  const key = 'student:policy:s1:off_campus';
  const lesson = { mode: 'lesson', resolvedAllowDomains: ['read.example'] };
  store.set('device:10.0.0.9', JSON.stringify({ studentId: 's1' }));
  store.set('classguard:dns:oncampus-subnets', '[]');
  backend = lesson;
  await cache.getDevice('10.0.0.9');
  assert.deepEqual(await cache.getPolicy('s1', '10.0.0.9'), lesson);

  backend = null;
  store.delete(key);
  assert.equal((await cache.getPolicy('s1', '10.0.0.9')).mode, 'lesson');
  redisDown = true;
  assert.equal((await cache.getDevice('10.0.0.9')).studentId, 's1');
  assert.equal((await cache.getPolicy('s1', '10.0.0.9')).mode, 'lesson');
  redisDown = false;
  store.set(key, JSON.stringify({ mode: 'standard' }));
  await cache.getPolicy('s1', '10.0.0.9');
  redisDown = true;
  assert.equal((await cache.getPolicy('s1', '10.0.0.9')).mode, 'standard', 'not after the lesson ended');
});

test('a code opens the site and what is under it, only for that address', async () => {
  const cache = fresh();
  store.set('classguard:override:10.0.0.9:example.org', '1');
  for (const [ip, domain, open] of [['10.0.0.9', 'example.org', true], ['10.0.0.9', 'www.example.org', true],
    ['10.0.0.9', 'notexample.org', false], ['10.0.0.9', 'org', false], ['10.0.0.8', 'example.org', false]]) {
    assert.equal(await cache.getOverrideForIp(ip, domain), open, domain);
  }
});
