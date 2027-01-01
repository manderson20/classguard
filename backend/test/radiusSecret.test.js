process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, mock, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../src/db');
const config = require('../src/config');
require('../src/redis').disconnect();
const radiusSecret = require('../src/services/radiusSecret');

let settings;
mock.method(pool, 'query', async (sql, params) => {
  if (sql.startsWith('SELECT key, value')) {
    return { rows: params.filter(k => k in settings).map(key => ({ key, value: settings[key] })) };
  }
  if (sql.includes("'radius_old_secret_at'")) settings.radius_old_secret_at = params[0];
  else if (params.length === 3) settings[params[0]] = params[1];
  else settings[params[0]] = 'true';
  return { rows: [] };
});
after(() => mock.restoreAll());
beforeEach(() => { settings = {}; process.env.INTERNAL_SECRET = 'server'; config.node.role = 'primary'; });

test('the primary makes one secret and stores it encrypted', async () => {
  const secret = await radiusSecret.current();
  assert.match(secret, /^[0-9a-f]{64}$/);
  assert.ok(!settings.radius_secret_sealed.includes(secret));
  config.node.role = 'standby';
  assert.equal(await radiusSecret.current(), secret);
});

test('a standby waits for the secret instead of making its own', async () => {
  config.node.role = 'standby';
  assert.equal(await radiusSecret.current(), null);
  assert.deepEqual(settings, {});
});

test('the old secret works, and is noted, until it is turned off', async () => {
  const secret = await radiusSecret.current();
  assert.equal(await radiusSecret.check('server'), true);
  assert.ok((await radiusSecret.oldSecret()).last_used);

  await radiusSecret.stopAcceptingOld();
  assert.equal((await radiusSecret.oldSecret()).accepted, false);
  assert.equal(await radiusSecret.check('server'), false);
  assert.equal(await radiusSecret.check(secret), true);
});

test('nothing else gets in, not even when the server has no secret', async () => {
  for (const own of ['server', '', undefined]) {
    if (own === undefined) delete process.env.INTERNAL_SECRET; else process.env.INTERNAL_SECRET = own;
    for (const given of [undefined, '', 'wrong', 'undefined']) assert.equal(await radiusSecret.check(given), false);
  }
});
