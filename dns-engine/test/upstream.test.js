const { test, beforeEach } = require('node:test');
const assert = require('node:assert');

// No Redis or backend: only the settings are needed here.
const settings = { upstreamIpv4: ['10.0.0.1', '10.0.0.2'], upstreamIpv6: [] };
require.cache[require.resolve('../src/policyCache')] = { exports: { getDnsEngineSettings: async () => settings } };
const { ask, health } = require('../src/upstream');

const A = 1, SERVFAIL = 2, NXDOMAIN = 3, REFUSED = 5;
const answer = (rcode = 0) => ({ header: { rcode }, answers: [] });

// servers: address -> a packet, or null for one that doesn't answer
function network(servers) {
  const asked = [];
  const transport = async (server, name, type, timeout) => {
    asked.push(`${server} ${timeout}`);
    if (!servers[server]) throw new Error('timed out');
    return servers[server];
  };
  return { asked, transport };
}

beforeEach(() => health.clear());

test('asks only the first server while it answers', async () => {
  const net = network({ a: answer(NXDOMAIN), b: answer() });
  const packet = await ask(['a', 'b'], 'x.test', A, net);
  assert.equal(packet.header.rcode, NXDOMAIN);
  assert.deepEqual(net.asked, ['a 2000']);
});

test('a server that stopped answering is asked last, and tried again later', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const servers = { a: null, b: answer() };
  const net = network(servers);
  for (let i = 0; i < 3; i++) await ask(['a', 'b'], 'x.test', A, net);
  assert.equal(net.asked.length, 6);

  net.asked.length = 0;
  await ask(['a', 'b'], 'x.test', A, net);
  assert.deepEqual(net.asked, ['b 2000'], 'skips the dead one');

  t.mock.timers.tick(30_000);
  servers.a = answer();
  net.asked.length = 0;
  await ask(['a', 'b'], 'x.test', A, net);
  await ask(['a', 'b'], 'x.test', A, net);
  assert.deepEqual(net.asked, ['a 2000', 'a 2000'], 'back to normal once it answers');
});

test('the last server gets longer, and no answer at all is an error', async () => {
  const net = network({});
  await assert.rejects(ask(['a', 'b'], 'x.test', A, net), /timed out/);
  assert.deepEqual(net.asked, ['a 2000', 'b 4000']);
});

test('a refusal is final for upstream servers, because a filter may refuse a blocked site', async () => {
  const net = network({ a: answer(REFUSED), b: answer() });
  assert.equal((await ask(['a', 'b'], 'x.test', A, net)).header.rcode, REFUSED);
  assert.deepEqual(net.asked, ['a 2000']);
});

test('with nextOnRefusal the next server is asked, and the refusal is kept if none knows', async () => {
  const net = network({ a: answer(SERVFAIL), b: answer() });
  assert.equal((await ask(['a', 'b'], 'x.test', A, { ...net, nextOnRefusal: true })).header.rcode, 0);
  const none = network({ a: answer(SERVFAIL), b: null });
  assert.equal((await ask(['a', 'b'], 'x.test', A, { ...none, nextOnRefusal: true })).header.rcode, SERVFAIL);
});
