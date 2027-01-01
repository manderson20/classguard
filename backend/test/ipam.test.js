// Finding a free address and adding one by hand in IP Address Management.
// Uses the test database of CI.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');

// Calls a route's own function, without signing in.
function call(method, path, params, body = {}) {
  const layer = require('../src/routes/ipam').stack.find(l => l.route?.path === path && l.route.methods[method]);
  return new Promise((done, fail) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(data) { done({ code: this.code, data }); }, setHeader() {}, send(data) { done({ code: this.code, data }); } };
    Promise.resolve(layer.route.stack.at(-1).handle({ params, body, query: { subnet_id: params.id }, user: { userId: null } }, res)).catch(fail);
  });
}

test('the next free address skips the gateway and the addresses DHCP gives out', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const { rows: [{ id }] } = await query(
    `INSERT INTO ipam_subnets (subnet, gateway, dhcp_enabled, dhcp_pool_start, dhcp_pool_end)
     VALUES ('10.213.7.0/24', '10.213.7.1', true, '10.213.7.2', '10.213.7.200') RETURNING id`);
  const next = async () => (await call('get', '/ipam-subnets/:id/next-free', { id })).data.ip;
  const add = (ip, hostname) => call('post', '/ipam-subnets/:id/addresses', { id }, { ip, hostname });
  try {
    assert.equal(await next(), '10.213.7.201');
    assert.equal((await add('10.213.7.201', '=1+1')).code, 201);
    assert.equal(await next(), '10.213.7.202');
    await query('UPDATE ipam_subnets SET dhcp_enabled = false, gateway = NULL WHERE id = $1', [id]);
    assert.equal(await next(), '10.213.7.1');
    const wrong = await add('192.168.5.5');
    assert.deepEqual([wrong.code, wrong.data.error], [400, "192.168.5.5 isn't in 10.213.7.0/24"]);
    assert.match((await call('get', '/export/addresses', { id })).data, /,'=1\+1,/); // a spreadsheet must not run it
    assert.equal((await add('10.213.7.201')).code, 409);
    // Left over from a deleted network: it can be added again.
    await query('UPDATE ip_addresses SET ipam_subnet_id = NULL WHERE ip = $1', ['10.213.7.201']);
    const again = await add('10.213.7.201', 'new');
    assert.deepEqual([again.code, again.data.hostname, await next()], [201, 'new', '10.213.7.1']);
  } finally {
    await query('DELETE FROM ip_addresses WHERE ipam_subnet_id = $1', [id]);
    await query('DELETE FROM ipam_subnets WHERE id = $1', [id]);
  }
});
