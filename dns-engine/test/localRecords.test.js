const { test } = require('node:test');
const assert = require('node:assert');

const zones = ['school.local', '8.20.10.in-addr.arpa'];
const A = (name, address) => ({ name, type: 1, class: 1, ttl: 300, address });
const C = (name, domain) => ({ name, type: 5, class: 1, ttl: 300, domain });
const records = {
  'A:dc1.school.local': [A('dc1.school.local', '10.0.0.1')],
  'CNAME:help.school.local': [C('help.school.local', 'WWW.school.local')],
  'CNAME:www.school.local': [C('www.school.local', 'dc1.school.local')],
  'CNAME:mail.school.local': [C('mail.school.local', 'ghs.example.com')],
  'CNAME:loop.school.local': [C('loop.school.local', 'loop.school.local')],
  'A:*.lab.school.local': [A('*.lab.school.local', '10.0.0.9')],
  'TXT:known.lab.school.local': [{ name: 'known.lab.school.local', type: 16, class: 1, ttl: 300, data: ['x'] }],
  'PTR:5.9.8.20.10.in-addr.arpa': [{ name: '5.9.8.20.10.in-addr.arpa', type: 12, class: 1, ttl: 300, domain: 'copier.school.local' }],
};
const stored = Object.fromEntries(Object.entries(records).map(([k, v]) => [k, JSON.stringify(v)]));
let redisDown = false, redisReady;
const up = (f) => async (...a) => { if (redisDown) throw new Error('Connection is closed.'); return f(...a); };
require.cache[require.resolve('../src/redis')] = { exports: {
  on: (_, f) => { redisReady = f; },
  smembers: up(() => zones),
  hgetall: up(() => stored),
  hmget: up((_, ...fields) => fields.map(f => stored[f] || null)),
} };
const { lookupLocal } = require('../src/localRecords');
const names = (r) => r.answers.map(a => a.address || a.domain || a.data[0]);

test('answers its own zones and leaves the rest', async () => {
  assert.deepEqual(names(await lookupLocal('dc1.school.local', 1)), ['10.0.0.1']);
  assert.deepEqual(names(await lookupLocal('5.9.8.20.10.in-addr.arpa', 12)), ['copier.school.local']);
  assert.deepEqual(await lookupLocal('nothing.school.local', 1), { answers: [] });
  assert.equal(await lookupLocal('example.com', 1), null);
});

test('follows aliases, also to a name outside the zone', async () => {
  assert.deepEqual(names(await lookupLocal('help.school.local', 1)), ['WWW.school.local', 'dc1.school.local', '10.0.0.1']);
  const mail = await lookupLocal('mail.school.local', 28);
  assert.deepEqual([names(mail), mail.target], [['ghs.example.com'], 'ghs.example.com']);
  assert.deepEqual(names(await lookupLocal('help.school.local', 5)), ['WWW.school.local']);
  assert.ok((await lookupLocal('loop.school.local', 1)).answers.length <= 8);
});

test('a "*" record answers names that have no record of their own', async () => {
  const r = await lookupLocal('pc1.lab.school.local', 1);
  assert.deepEqual([names(r), r.answers[0].name], [['10.0.0.9'], 'pc1.lab.school.local']);
  assert.deepEqual(names(await lookupLocal('known.lab.school.local', 1)), []);
});

test('the same answers while Redis is down', async () => {
  redisReady();
  await new Promise(setImmediate);
  redisDown = true;
  assert.deepEqual(names(await lookupLocal('help.school.local', 1)), ['WWW.school.local', 'dc1.school.local', '10.0.0.1']);
  assert.deepEqual(names(await lookupLocal('pc1.lab.school.local', 1)), ['10.0.0.9']);
  assert.equal(await lookupLocal('example.com', 1), null);
  redisDown = false;
});
