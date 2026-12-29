// Dry Run Mode outside the DNS engine. Redis and the database are stand-ins:
// the real switch would turn blocking off for tests running beside this one.
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const redis = require('../src/redis');
const db = require('../src/db');

const store = new Map();
redis.get = async k => store.get(k) ?? null;
redis.set = async (k, v, ex, ttl) => { store.set(k, v); store.ttl = ttl; };
redis.del = async k => store.delete(k);
let setting = null;
db.query = async () => ({ rows: setting ? [{ value: setting }] : [] });
const { forChrome, syncState } = require('../src/services/dryRun');

const KEY = 'classguard:dry-run';
const policy = {
  mode: 'standard', resolvedAllowDomains: ['ok.example'], resolvedDenyDomains: ['bad.example'], block_direct_ip: true,
  resolvedUrlRules: [{ pattern: 'a.example/x', rule_type: 'deny' }, { pattern: 'a.example/y', rule_type: 'allow' }],
};

test('Chrome gets no block rules while dry run is on, and all of them after', async () => {
  assert.deepEqual(await forChrome(policy), policy);
  store.set(KEY, '{}');
  const open = await forChrome(policy);
  assert.deepEqual([open.resolvedDenyDomains, open.block_direct_ip, open.resolvedUrlRules.map(r => r.rule_type)], [[], false, ['allow']]);
  assert.deepEqual(open.resolvedAllowDomains, ['ok.example']);
  assert.equal((await forChrome({ ...policy, mode: 'lesson' })).mode, 'lesson');
  store.delete(KEY);
  assert.deepEqual((await forChrome(policy)).resolvedDenyDomains, ['bad.example']);
});

test('every server follows the shared setting', async () => {
  setting = JSON.stringify({ active: true, expiresAt: Date.now() + 600_000 });
  await syncState();
  assert.ok(store.has(KEY) && store.ttl > 590 && store.ttl <= 600);
  setting = JSON.stringify({ active: true, expiresAt: Date.now() - 1 });
  await syncState();
  assert.ok(!store.has(KEY), 'an expired one is off');
  store.set(KEY, 'x');
  setting = null;
  await syncState();
  assert.ok(!store.has(KEY));
});
