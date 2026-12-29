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
let testing = [];
redis.sismember = async (k, id) => (testing.includes(id) ? 1 : 0);
redis.multi = () => { const m = { del: () => m, sadd: (k, ...ids) => { testing = ids; return m; }, exec: async () => {} }; testing = []; return m; };
let setting = null;
db.query = async (sql, params) => {
  if (sql.startsWith('INSERT')) setting = params[1];
  if (sql.startsWith('DELETE')) setting = null;
  if (sql.includes('passive_test_classes')) return { rows: [{ student_id: 'pilot' }] };
  return { rows: setting ? [{ value: setting }] : [] };
};
const { forChrome, syncState, setPassive, isPassive } = require('../src/services/dryRun');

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

test('passive mode has no end, reaches every server, and leaves pages alone', async () => {
  const strict = { ...policy, safe_search: true, block_ai_mode: true, youtube_restricted: 'strict', youtube_categories: { mode: 'allowlist' }, googleAccountDomains: ['school.example'] };
  await setPassive(true, 'admin@school.example');
  store.clear(); // another server, or a restart with an empty Redis
  delete store.ttl;
  await syncState();
  assert.ok(store.has(KEY));
  assert.equal(store.ttl, undefined, 'never expires');
  assert.ok(await isPassive());

  const open = await forChrome(strict);
  assert.deepEqual([open.resolvedDenyDomains, open.safe_search, open.block_ai_mode, open.youtube_restricted, open.youtube_categories.mode, open.googleAccountDomains],
    [[], false, false, 'off', 'off', []]);

  assert.deepEqual(await forChrome(strict, 'someone'), open);
  assert.deepEqual(await forChrome(strict, 'pilot'), strict, 'a test class gets real blocking');
  assert.deepEqual([await isPassive('pilot'), await isPassive('someone')], [false, true]);

  const get = redis.get;
  redis.get = async () => { throw new Error('down'); };
  assert.ok(await isPassive(), 'a Redis outage doesn’t start blocking');
  redis.get = get;

  await setPassive(false);
  await syncState();
  assert.ok(!store.has(KEY));
  assert.deepEqual(await forChrome(strict), strict);
});

test('dry run doesn’t touch safe search', async () => {
  store.set(KEY, JSON.stringify({ active: true, expiresAt: Date.now() + 60_000 }));
  const open = await forChrome({ ...policy, safe_search: true });
  assert.deepEqual([open.dryRun, open.passive, open.safe_search], [true, undefined, true]);
  testing = ['pilot'];
  assert.ok((await forChrome(policy, 'pilot')).dryRun, 'test classes only matter in passive mode');
  store.clear();
});
