process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const fs = require('node:fs');
const path = require('node:path');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const { pool } = require('../src/db');
const kea = require('../src/services/kea');
const dhcpKeaSync = require('../src/services/dhcpKeaSync');
const serverAddresses = require('../src/services/serverAddresses');
const replaced = require('../src/services/replaced');

let sent, loaded, listening, rows, dbIdentity, peer;
beforeEach(() => {
  sent = []; loaded = []; listening = [];
  rows = { dhcp_subnets: [SUBNET], dhcp_options: [], dhcp_reservations: [], nodes: [] };
  process.env.DNS_BIND_IP = '10.0.0.5';
  axios.post = async (url, body) => {
    sent.push(body);
    if (body.command === 'config-get') return { data: [{ result: 0, arguments: { Dhcp4: { subnet4: loaded, 'interfaces-config': { interfaces: listening } } } }] };
    if (body.command === 'lease4-get-all') {
      return { data: [{ result: 0, arguments: { leases: [{ 'ip-address': '10.1.0.9', 'hw-address': 'aa:bb:cc:dd:ee:ff', cltt: 1000, 'valid-lft': 600 }] } }] };
    }
    return { data: [{ result: 0 }] };
  };
  dbIdentity = { id: '77', timeline: 1 }; peer = null;
  axios.get = async () => {
    if (!peer) throw new Error('not reachable');
    return { data: peer };
  };
  pool.query = async (sql) => {
    if (sql.includes('pg_control_system')) return { rows: [dbIdentity] };
    if (sql.includes('INSERT INTO settings')) return { rows: [] };
    if (sql.includes('COUNT(*)')) return { rows: [{ active: rows.dhcp_subnets.length }] };
    return { rows: rows[/FROM (\w+)/.exec(sql)[1]] };
  };
});

const SUBNET = { id: 's', kea_subnet_id: 1, subnet: '10.1.0.0/24', pool_start: '10.1.0.10', pool_end: '10.1.0.99', lease_time_seconds: 3600, dns_servers: null };
const options = (subnet) => Object.fromEntries(subnet['option-data'].map(o => [o.name, o.data]));

test('asks for every lease without an empty list of subnets, and says when each one ends', async () => {
  const [lease] = await kea.getLeases();
  assert.ok(!('arguments' in sent[0]));
  assert.equal(lease['hw-addr'], 'aa:bb:cc:dd:ee:ff');
  assert.equal(lease.expire, 1600);
});

test('ends a lease by the parameter name Kea knows', async () => {
  await kea.deleteLease('10.1.0.9');
  assert.deepEqual(sent[0].arguments, { 'ip-address': '10.1.0.9' });
});

test('devices get every ClassGuard server for DNS when a subnet has none', async () => {
  rows.nodes = [{ api_url: 'https://10.0.0.6' }, { api_url: 'https://guard.school.org' }, { api_url: null }];
  const server = { address: serverAddresses.ownAddress(), dnsServers: await serverAddresses.dnsServers() };
  const sentOptions = options(kea.dbRowToKeaSubnet(SUBNET, [], [], server));
  assert.equal(sentOptions['domain-name-servers'], '10.0.0.5, 10.0.0.6');
  assert.equal(sentOptions['dhcp-server-identifier'], '10.0.0.5');

  const own = kea.dbRowToKeaSubnet({ ...SUBNET, dns_servers: ['10.9.9.9'] }, [], [], server);
  assert.equal(options(own)['domain-name-servers'], '10.9.9.9');
  const shared = kea.dbRowToKeaSubnet(SUBNET, [{ is_active: true, option_name: 'domain-name-servers', option_data: '10.8.8.8' }], [], server);
  assert.equal(options(shared)['domain-name-servers'], '10.8.8.8');
});

test('never tells a device to ask itself for DNS, and sends nothing it does not know', () => {
  const subnet = kea.dbRowToKeaSubnet({ ...SUBNET, dns_servers: ['127.0.0.1'] });
  assert.deepEqual(subnet['option-data'], []);
});

test('sends nothing before the other servers were asked which one is the primary', async () => {
  assert.equal(await dhcpKeaSync.restoreIfEmpty(), false);
  await assert.rejects(dhcpKeaSync.run(), /still asking/);
  assert.equal(sent.length, 0);

  rows.nodes = [{ node_id: 'b', api_url: 'http://10.0.0.6' }]; // off, so it says nothing
  await replaced.check();
  assert.equal(replaced.getState(), 'current');
});

test('sends the subnets again only when Kea has lost them', async () => {
  assert.equal(await dhcpKeaSync.restoreIfEmpty(), true);
  const set = sent.find(s => s.command === 'config-set');
  assert.equal(set.arguments.Dhcp4.subnet4[0].subnet, '10.1.0.0/24');

  assert.deepEqual(set.arguments.Dhcp4['interfaces-config'].interfaces, ['*']);

  sent = []; loaded = [{ id: 1 }]; listening = ['*'];
  assert.equal(await dhcpKeaSync.restoreIfEmpty(), false);
  rows.dhcp_subnets = []; loaded = [];
  assert.equal(await dhcpKeaSync.restoreIfEmpty(), false);
  assert.ok(!sent.some(s => s.command === 'config-set'));
});

test('Kea listens to nobody while it has no subnets, or it refuses renewals', async () => {
  for (const [file, key] of [['kea-dhcp4.conf', 'Dhcp4'], ['kea-dhcp6.conf', 'Dhcp6']]) {
    const text = fs.readFileSync(path.join(__dirname, '../../infrastructure/kea', file), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    assert.deepEqual(JSON.parse(text)[key]['interfaces-config'].interfaces, [], file);
  }
  listening = ['*']; rows.dhcp_subnets = [];
  await dhcpKeaSync.run();
  assert.deepEqual(sent.find(s => s.command === 'config-set').arguments.Dhcp4['interfaces-config'].interfaces, []);

  // Subnets without listening, such as from the version before an update.
  rows.dhcp_subnets = [SUBNET]; loaded = [{ id: 1 }]; listening = [];
  assert.equal(await dhcpKeaSync.restoreIfEmpty(), true);
});

test('the primary that took over last is the one that counts', () => {
  const own = { cluster: 'c', timeline: 2 };
  const other = { node_id: 'b', role: 'primary', in_recovery: false, cluster: 'c', timeline: 3 };
  const replacedBy = (a) => replaced.compare(own, [a]).replacedBy?.node_id;
  assert.equal(replacedBy(other), 'b');
  assert.equal(replacedBy({ ...other, role: 'standby' }), 'b', 'promoted a moment ago');
  assert.equal(replacedBy({ ...other, in_recovery: true }), undefined, 'a standby');
  assert.equal(replacedBy({ ...other, cluster: 'x' }), undefined, 'a separate install');
  assert.equal(replacedBy({ ...other, timeline: 2 }), undefined);
  assert.equal(replacedBy(null), undefined, 'switched off');

  const older = replaced.compare(own, [{ ...other, timeline: 1 }]);
  assert.equal(older.replacedBy, null);
  assert.equal(older.replaces[0].node_id, 'b');
  assert.equal(older.conflict, true);

  // A version from before this existed answers without a timeline.
  const before = replaced.compare(own, [{ node_id: 'b', role: 'primary', in_recovery: false }]);
  assert.deepEqual([before.conflict, before.replacedBy], [true, null]);
});

test('a primary that was replaced takes its subnets out of Kea and stays quiet', async () => {
  rows.nodes = [{ node_id: 'b', api_url: 'http://10.0.0.6' }];
  peer = { node_id: 'b', role: 'primary', in_recovery: false, cluster: (await replaced.identity()).cluster, timeline: 2 };
  await replaced.check();
  loaded = [{ id: 1 }];
  assert.equal(await dhcpKeaSync.restoreIfEmpty(), false);
  assert.deepEqual(sent.find(s => s.command === 'config-set').arguments.Dhcp4.subnet4, []);
  await assert.rejects(dhcpKeaSync.run(), /b is the primary server now/);

  // Also while the new primary can't be reached for a moment.
  sent = []; loaded = []; peer = null;
  await replaced.check();
  assert.equal(await dhcpKeaSync.restoreIfEmpty(), false);
  assert.ok(!sent.some(s => s.command === 'config-set'));
});
