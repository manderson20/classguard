// What Windows Import may touch: never something that is on or made here.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const stub = (path, exports) => { const id = require.resolve(path); require.cache[id] = { id, filename: id, loaded: true, exports }; };
let db, log, refuse;
const select = (sql) => (/^SELECT subnet::text/.test(sql) ? db.subnets : /FROM dns_zones$/.test(sql) ? db.zones : /FROM dns_forward_zones$/.test(sql) ? db.forwards : []);
const query = async (sql) => {
  log.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
  return { rows: /^INSERT INTO (dhcp_subnets|dns_zones)/.test(sql) ? [{ id: 's1', kea_subnet_id: 7, subnet: '10.20.8.0/24' }] : select(sql.trim()) };
};
stub('../src/db', { pool: { query, connect: async () => ({ query, release() {} }) }, query });
stub('../src/redis', { del: async () => {} });
stub('../src/services/kea', {
  testSubnets: async () => { if (refuse) throw new Error('no thanks'); },
  saveLease: async (l) => { log.push(`lease ${l.ip}`); },
});
stub('../src/services/dhcpKeaSync', { buildSubnets: async () => [], copyLeasesAgain: async () => { log.push('copy'); }, run: async () => { log.push('sync'); } });
stub('../src/services/dhcpIpamSync', { syncSubnetToIpam: async () => {}, syncReservationToIpam: async () => {} });
stub('../src/services/localDnsCache', { rebuildCache: async () => { log.push('cache'); } });
const { preview, run } = require('../src/services/windowsImport');

const lease = (ip, expires) => ({ ip, clientId: 'aa-bb-cc-00-00-01', name: '', state: 'Active', expires });
const file = {
  format: 'classguard-windows-export', version: 1, computer: 'DC1',
  dhcp: { scopes: [{ scopeId: '10.20.8.0', mask: '255.255.255.0', name: 'Library', state: 'Active', start: '10.20.8.20', end: '10.20.8.90', leaseSeconds: 3600,
    leases: [lease('10.20.8.21', '2099-01-01T00:00:00Z'), lease('10.20.8.22', '2001-01-01T00:00:00Z')] }] },
  dns: { zones: [{ name: 'school.local', type: 'Primary', records: [{ name: 'a', type: 'A', value: '10.0.0.1' }] }] },
};
const picked = { subnets: ['10.20.8.0/24'], zones: ['school.local'] };
beforeEach(() => { db = { subnets: [], zones: [], forwards: [] }; log = []; refuse = false; });

test('the preview saves nothing', async () => {
  const plan = await preview(file);
  assert.deepEqual([plan.subnets[0].state, plan.zones[0].state, plan.keaProblem], ['new', 'new', null]);
  assert.ok(log.includes('ROLLBACK') && !log.includes('COMMIT'));
});

test('imported switched off, nothing is sent to the DHCP server or DNS', async () => {
  const result = await run(file, {}, picked, {});
  assert.deepEqual([result.subnets, result.zones, result.leases], [1, 1, 0]);
  assert.ok(log.includes('COMMIT'));
  for (const sent of ['sync', 'cache', 'lease 10.20.8.21']) assert.ok(!log.includes(sent), sent);
});

test('turned on, the addresses in use come along', async () => {
  assert.equal((await run(file, {}, picked, { turnOn: true })).leases, 1);
  assert.deepEqual(log.filter(l => /^(COMMIT|sync|cache|lease|copy)/.test(l)), ['COMMIT', 'cache', 'sync', 'lease 10.20.8.21', 'copy']);
});

test('a refusal by the DHCP server changes nothing', async () => {
  refuse = true;
  await assert.rejects(run(file, {}, picked, { turnOn: true }), /Nothing was changed.*no thanks/);
  assert.ok(log.includes('ROLLBACK') && !log.includes('COMMIT'));
});

test('what is on, made in ClassGuard or overlapping is left alone', async () => {
  const subnet = (subnet, is_active, windows_import) => ({ subnet, label: null, is_active, windows_import });
  for (const [row, state] of [[subnet('10.20.8.0/24', true, true), 'on'], [subnet('10.20.8.0/24', false, false), 'here'], [subnet('10.20.0.0/16', true, false), 'new']]) {
    db.subnets = [row];
    assert.equal((await preview(file)).subnets[0].state, state);
    await assert.rejects(run(file, {}, picked, {}), /can't be imported/);
  }
  db.subnets = [subnet('10.20.8.0/24', false, true)];
  assert.equal((await run(file, {}, picked, {})).subnets, 1);
});
