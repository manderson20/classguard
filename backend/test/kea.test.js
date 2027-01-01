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

let sent, loaded, listening, rows;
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
  pool.query = async (sql) => {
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
