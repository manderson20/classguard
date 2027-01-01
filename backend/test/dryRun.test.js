// Passive Mode outside the DNS engine (its older name was dry run). Redis and the database are stand-ins:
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
redis.set = async (k, v, px, ttl) => { store.set(k, v); store.ttl = ttl; };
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
const { forChrome, syncState, setPassive, isOn, currentState } = require('../src/services/dryRun');

const KEY = 'classguard:dry-run';
const policy = {
  mode: 'standard', resolvedAllowDomains: ['ok.example'], resolvedDenyDomains: ['bad.example'], block_direct_ip: true, defaultAction: 'block',
  resolvedUrlRules: [{ pattern: 'a.example/x', rule_type: 'deny' }, { pattern: 'a.example/y', rule_type: 'allow' }],
};

test('Chrome gets no block rules while passive mode is on, and all of them after', async () => {
  assert.deepEqual(await forChrome(policy), policy);
  store.set(KEY, '{}');
  const open = await forChrome(policy);
  assert.deepEqual([open.resolvedDenyDomains, open.block_direct_ip, open.resolvedUrlRules.map(r => r.rule_type)], [[], false, ['allow']]);
  assert.deepEqual(open.resolvedAllowDomains, ['ok.example']);
  const inClass = await forChrome({ ...policy, mode: 'lesson', lessonSchoolBlocked: ['listed.example'] });
  assert.deepEqual([inClass.mode, inClass.resolvedAllowDomains, inClass.lessonSchoolBlocked], ['lesson', ['ok.example', 'listed.example'], []],
    'a class stays limited, but the school blocks nothing on the teacher’s list');
  assert.equal(open.defaultAction, 'allow');
  store.delete(KEY);
  assert.deepEqual((await forChrome(policy)).resolvedDenyDomains, ['bad.example']);
});

test('every server follows the shared setting', async () => {
  setting = JSON.stringify({ active: true, expiresAt: Date.now() + 600_000 });
  await syncState();
  assert.ok(store.has(KEY) && store.ttl > 590_000 && store.ttl <= 600_000);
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
  assert.ok(await isOn());

  const open = await forChrome(strict);
  assert.deepEqual([open.resolvedDenyDomains, open.safe_search, open.block_ai_mode, open.youtube_restricted, open.youtube_categories.mode, open.googleAccountDomains],
    [[], false, false, 'off', 'off', []]);

  assert.deepEqual(await forChrome(strict, 'someone'), open);
  assert.deepEqual(await forChrome(strict, 'pilot'), strict, 'a test class gets real blocking');
  assert.deepEqual([await isOn('pilot'), await isOn('someone')], [false, true]);

  const get = redis.get;
  redis.get = async () => { throw new Error('down'); };
  assert.ok(await isOn(), 'a Redis outage doesn’t start blocking');
  redis.get = get;

  await setPassive(false);
  await syncState();
  assert.ok(!store.has(KEY));
  assert.deepEqual(await forChrome(strict), strict);
});

test('an end time turns blocking back on by itself, on every server', async () => {
  await setPassive(true, 'admin@school.example', 30);
  assert.ok(store.ttl > 1_790_000 && store.ttl <= 1_800_000);
  store.clear();
  await syncState();
  assert.ok(store.ttl > 1_790_000 && store.ttl <= 1_800_000, 'another server ends it at the same time');

  await setPassive(true, 'someone-else@school.example');
  const state = await currentState();
  assert.deepEqual([state.expiresAt, state.enabledBy, store.ttl], [undefined, 'admin@school.example', undefined], 'the end can be taken away while it is on');

  store.set(KEY, JSON.stringify({ ...state, expiresAt: Date.now() - 1 }));
  assert.deepEqual(await forChrome(policy), policy);
  store.clear();
  setting = null;
});

test('a dry run from before the update stays on until its end', async () => {
  setting = JSON.stringify({ active: true, durationMinutes: 60, expiresAt: Date.now() + 60_000 });
  await syncState();
  const open = await forChrome({ ...policy, safe_search: true }, 'someone');
  assert.deepEqual([open.dryRun, open.passive, open.safe_search, open.resolvedDenyDomains], [true, true, false, []]);
  store.clear();
  setting = null;
});
