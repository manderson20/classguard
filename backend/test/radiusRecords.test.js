process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, mock, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../src/db');
const redis = require('../src/redis');
redis.disconnect();
require.cache[require.resolve('../src/services/primaryNode')] = { exports: {
  findPrimary: async () => ({ request: async ({ path, data }) => {
    if (!primaryUp) throw new Error('down');
    sent.push([path, ...data.records]);
  } }),
} };
const { record, write, sendQueued } = require('../src/services/radiusRecords');

let readOnly, written, queue, sent, primaryUp;
const fail = (code) => Object.assign(new Error(code), { code });
mock.method(pool, 'query', async (sql, params) => {
  if (readOnly) throw fail('25006');
  if (params.includes('not-an-address')) throw fail('22P02');
  written.push(params);
  return { rows: [] };
});
mock.method(redis, 'pipeline', () => {
  const p = { rpush: (_, v) => { queue.push(v); return p; }, ltrim: () => p, exec: async () => [] };
  return p;
});
mock.method(redis, 'lrange', async (_, a, b) => queue.slice(a, b + 1));
mock.method(redis, 'ltrim', async (_, a) => { queue = queue.slice(a); });
mock.method(console, 'error', () => {});
after(() => mock.restoreAll());
beforeEach(() => { readOnly = false; primaryUp = true; written = []; queue = []; sent = []; });

const signIn = { username: 'a@example.org', mac: 'AA:BB:CC:00:00:01', nasIp: '10.0.0.2', result: 'accepted', authType: 'eap-ttls' };

test('the primary writes at once', async () => {
  await record('signIn', signIn);
  assert.equal(written.length, 1);
  assert.equal(queue.length, 0);
});

test('a standby keeps records until the primary has them', async () => {
  readOnly = true;
  primaryUp = false;
  await record('signIn', signIn);
  await assert.rejects(sendQueued());
  assert.equal(queue.length, 1);

  primaryUp = true;
  await sendQueued();
  assert.equal(queue.length, 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], '/api/v1/radius/internal/records');
  assert.equal(sent[0][1].username, signIn.username);
  assert.ok(sent[0][1].at, 'keeps the time of the sign-in');
});

test('a broken record does not hold up the others', async () => {
  const at = new Date().toISOString();
  await write([{ kind: 'signIn', at, ...signIn, nasIp: 'not-an-address' }, { kind: 'signIn', at, ...signIn }, { kind: 'other' }]);
  assert.equal(written.length, 1);
});
