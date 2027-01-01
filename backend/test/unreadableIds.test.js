// An id or MAC address nobody could have is the caller's mistake, not a server error.
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const answer = () => ({ code: 200, status(c) { this.code = c; return this; }, json(data) { this.data = data; } });

test('a DHCPv6 id that is not a whole number is not found', () => {
  const router = require('../src/routes/dhcpv6');
  for (const name of ['id', 'optId']) {
    for (const [id, passes] of [['7', true], ['00000000-0000-4000-8000-000000000000', false], ['99999999999', false]]) {
      const res = answer();
      let next = false;
      router.params[name][0]({}, res, () => { next = true; }, id);
      assert.deepEqual([next, res.code], passes ? [true, 200] : [false, 404], `${name} ${id}`);
    }
  }
});

test('looking up something that is not a MAC address is refused', async () => {
  const layer = require('../src/routes/network').stack.find(l => l.route?.path === '/clients/lookup/:mac');
  const res = answer();
  await layer.route.stack.at(-1).handle({ params: { mac: 'printer' } }, res);
  assert.deepEqual([res.code, res.data.error], [400, "That isn't a MAC address"]);
});
