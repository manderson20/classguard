process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const fs = require('node:fs');
const path = require('node:path');
const { test, beforeEach } = require('node:test');
const os = require('node:os');
const assert = require('node:assert/strict');
const axios = require('axios');
const crypto = require('node:crypto');
const { pool } = require('../src/db');
const config = require('../src/config');
const dhcpPair = require('../src/services/dhcpPair');
const { seal } = require('../src/services/secretBox');
const kea = require('../src/services/kea');
const dhcpKeaSync = require('../src/services/dhcpKeaSync');
const serverAddresses = require('../src/services/serverAddresses');
const replaced = require('../src/services/replaced');

let sent, running, rows, dbIdentity, peer;
beforeEach(() => {
  sent = []; running = { subnet4: [], 'hooks-libraries': [{ library: '/x/libdhcp_lease_cmds.so' }] };
  rows = { dhcp_subnets: [SUBNET], dhcp_options: [], dhcp_reservations: [], nodes: [], settings: [] };
  config.node.role = 'primary'; config.node.id = 'one';
  process.env.DNS_BIND_IP = '10.0.0.5';
  axios.post = async (url, body) => {
    sent.push(body);
    if (body.command === 'config-get') return { data: [{ result: 0, arguments: { Dhcp4: running } }] };
    if (body.command === 'config-set') running = body.arguments.Dhcp4;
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

const commands = () => sent.map(s => s.command).filter(c => c !== 'config-get');

test('sends nothing before the other servers were asked which one is the primary', async () => {
  await assert.rejects(dhcpKeaSync.run(), /still asking/);
  assert.equal(sent.length, 0);

  rows.nodes = [{ node_id: 'b', api_url: 'http://10.0.0.6' }]; // off, so it says nothing
  await replaced.check();
  assert.equal(replaced.getState(), 'current');
});

test('sends the subnets when they changed or Kea lost them, and not more often', async () => {
  assert.equal((await dhcpKeaSync.run()).changed, true);
  assert.equal(running.subnet4[0].subnet, '10.1.0.0/24');
  assert.deepEqual(commands(), ['config-set']); // config-test would break the pair, see testSubnets()

  sent = [];
  assert.equal((await dhcpKeaSync.run()).changed, false);
  assert.deepEqual(commands(), []);
  rows.dhcp_reservations = [{ subnet_id: 's', mac_address: 'aa:bb:cc:00:00:01', ip_address: '10.1.0.5' }];
  assert.equal((await dhcpKeaSync.run()).changed, true);

  running = { subnet4: [] };
  assert.equal((await dhcpKeaSync.run()).restarted, true);
});

test('asks Kea about subnets without using them', async () => {
  axios.post = async (url, { command, arguments: a }) => {
    if (command === 'config-get') return { data: [{ result: 0, arguments: { Dhcp4: running } }] };
    assert.equal(command, 'config-set');
    const refused = a.Dhcp4.subnet4.find(s => s.wrong || s['option-data'][0]?.name === 'classguard-only-a-test');
    assert.ok(refused);
    return { data: [{ result: 1, text: refused.wrong || "definition for the option 'dhcp4.classguard-only-a-test' does not exist" }] };
  };
  await kea.testSubnets([{ 'option-data': [] }]);
  await assert.rejects(kea.testSubnets([{ 'option-data': [], wrong: 'a pool is wrong' }]), /a pool is wrong/);
});

test('without a working pair the primary carries on alone', async () => {
  config.kea.certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-'));
  rows.settings = [{ value: seal(JSON.stringify(dhcpPair.makeCertificate())) }];
  rows.nodes = [['one', 'primary'], ['two', 'standby']].map(([node_id, ha_role], i) =>
    ({ node_id, hostname: node_id, ha_role, api_url: `http://10.0.0.${i + 1}:3001` }));
  const post = axios.post;
  axios.post = async (url, body) => (JSON.stringify(body).includes('libdhcp_ha')
    ? { data: [{ result: 1, text: 'One or more hook libraries failed to load' }] } : post(url, body));
  await assert.rejects(dhcpKeaSync.run(), /failed to load/);
  assert.equal(running.subnet4.length, 1);
  config.node.role = 'standby'; config.node.id = 'two';
  await assert.rejects(dhcpKeaSync.run(), /failed to load/);
  assert.deepEqual(running.subnet4, []);
});

test('two servers work as a pair, others give out nothing', async () => {
  config.kea.certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-'));
  const pair = dhcpPair.makeCertificate();
  assert.ok(new crypto.X509Certificate(pair.cert).checkPrivateKey(crypto.createPrivateKey(pair.key)));
  rows.settings = [{ value: seal(JSON.stringify(pair)) }];
  const node = (node_id, ha_role, n) => ({ node_id, hostname: node_id, ha_role, api_url: `http://10.0.0.${n}:3001` });
  rows.nodes = [node('one', 'primary', 1), node('two', 'standby', 2), node('three', 'standby', 3)];
  const ha = () => running['hooks-libraries'].find(h => h.library.endsWith('libdhcp_ha.so'))?.parameters['high-availability'][0];

  await dhcpKeaSync.run();
  assert.deepEqual(ha().peers.map(p => [p.name, p.url, p.role]), [['one', 'https://0.0.0.0:8001/', 'primary'], ['two', 'https://10.0.0.2:8001/', 'standby']]);
  assert.equal(running['hooks-libraries'].length, 2);
  assert.ok(ha()['require-client-certs'] && ha()['restrict-commands']);
  assert.equal(fs.statSync(path.join(config.kea.certDir, 'key.pem')).mode & 0o077, 0);

  config.node.role = 'standby'; config.node.id = 'two';
  await dhcpKeaSync.run();
  assert.deepEqual(ha().peers.map(p => p.url), ['https://10.0.0.1:8001/', 'https://0.0.0.0:8001/']);
  assert.equal(running.subnet4.length, 1);

  config.node.id = 'three';
  await dhcpKeaSync.run();
  assert.deepEqual([running.subnet4, ha()], [[], undefined]);

  // Without the other server it's a single DHCP server again.
  config.node.role = 'primary'; config.node.id = 'one'; rows.nodes = [rows.nodes[0]];
  await dhcpKeaSync.run();
  assert.deepEqual([running.subnet4.length, ha()], [1, undefined]);
});

test('says who gives out addresses', () => {
  const pair = { primary: { node_id: 'one', hostname: 'cg1' }, standby: { node_id: 'two', hostname: 'cg2' } };
  const read = (id, local, remote) => dhcpPair.readStatus({ 'high-availability': [{ 'ha-servers': { local, remote } }] }, pair, id);
  const ok = { 'communication-interrupted': false };
  assert.deepEqual(read('one', { state: 'hot-standby', scopes: ['one'] }, { 'last-state': 'hot-standby', 'last-scopes': [], ...ok }),
    { state: 'ready', active: 'cg1', this_server: 'cg1', partner: 'cg2' });
  assert.equal(read('two', { state: 'hot-standby', scopes: [] }, { 'last-state': 'hot-standby', 'last-scopes': ['one'], ...ok }).active, 'cg1');
  assert.equal(read('two', { state: 'partner-down', scopes: ['one'] }, { 'last-state': 'unavailable', 'communication-interrupted': true }).state, 'alone');
  assert.equal(read('one', { state: 'waiting', scopes: [] }, { 'last-state': 'hot-standby', ...ok }).state, 'starting');
  assert.equal(dhcpPair.readStatus({}, pair, 'one'), null);
});

test('Kea listens to nobody while it has no subnets, or it refuses renewals', async () => {
  for (const [file, key] of [['kea-dhcp4.conf', 'Dhcp4'], ['kea-dhcp6.conf', 'Dhcp6']]) {
    const text = fs.readFileSync(path.join(__dirname, '../../infrastructure/kea', file), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    assert.deepEqual(JSON.parse(text)[key]['interfaces-config'].interfaces, [], file);
  }
  const listening = () => running['interfaces-config'].interfaces;
  await dhcpKeaSync.run();
  assert.deepEqual(listening(), ['*']);
  rows.dhcp_subnets = [];
  await dhcpKeaSync.run();
  assert.deepEqual(listening(), []);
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
  rows.nodes = ['one', 'b'].map((node_id, n) => ({ node_id, ha_role: n ? 'standby' : 'primary', api_url: `http://10.0.0.${n + 5}` }));
  running = { subnet4: [{ id: 1 }] };
  await assert.rejects(dhcpKeaSync.run(), /b is the primary server now/);
  assert.deepEqual(running.subnet4, []);
  assert.deepEqual(running['interfaces-config'].interfaces, []);
  assert.equal(await dhcpPair.members(), null, 'not a partner of the new primary either');

  // Also while the new primary can't be reached for a moment.
  sent = []; peer = null;
  await replaced.check();
  await assert.rejects(dhcpKeaSync.run({ force: false }), /b is the primary server now/);
  assert.deepEqual(running.subnet4, []);
});
