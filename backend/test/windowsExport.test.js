const { test } = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('../src/services/windowsExport');
const ipv4 = require('../src/services/ipv4');
const { dbRowToKeaSubnet } = require('../src/services/kea');

const option = (id, name, value, more = {}) => ({ id, name, value, policy: '', vendorClass: '', userClass: '', ...more });
const scope = (more = {}) => ({
  scopeId: '10.20.8.0', mask: '255.255.252.0', name: 'Library', state: 'Active', start: '10.20.8.20', end: '10.20.11.250',
  leaseSeconds: 28800, superscope: '', exclusions: [{ start: '10.20.9.0', end: '10.20.9.15' }],
  options: [option(3, 'Router', ['10.20.8.1']), option(51, 'Lease', ['28800']), option(67, 'Bootfile Name', ['\\\\srv\\x64\\a,b.com']),
    option(43, 'Vendor Specific Info', ['0x1', '0x4', '0xa', '0x14', '0x0', '0x5']), option(67, 'Bootfile Name', ['x.efi'], { policy: 'UEFI' }),
    option(252, 'WPAD', ['http://x'])],
  policies: ['UEFI'],
  reservations: [{ ip: '10.20.9.5', clientId: 'aa-bb-cc-00-00-10', name: 'Library Copier', description: '2nd floor', options: [] },
    { ip: '10.20.8.30', clientId: 'ff-00-11-22-33-00-01', name: 'odd', description: '', options: [] }],
  leases: [{ ip: '10.20.8.77', clientId: 'aa-bb-cc-00-00-77', name: 'cb-77.', state: 'Active', expires: '2030-01-01T00:00:00Z' },
    { ip: '10.20.9.5', clientId: 'aa-bb-cc-00-00-10', name: '', state: 'ActiveReservation', expires: null }],
  ...more,
});
const file = (more = {}) => ({
  format: 'classguard-windows-export', version: 1, computer: 'DC1', problems: [],
  dhcp: { scopes: [scope()], options: [option(6, 'DNS Servers', ['10.20.0.10', '10.20.0.11']), option(15, 'Domain', ['school.local']), option(42, 'NTP', ['10.20.0.10'])] },
  dns: { forwarders: [], zones: [
    { name: 'School.local', type: 'Primary', reverse: false, servers: [], records: [
      { name: '@', type: 'SOA', ttl: 3600, value: null }, { name: 'DC1', type: 'A', ttl: 3600, value: '10.20.0.10' },
      { name: 'pc5', type: 'A', ttl: 1200, dynamic: true, value: '10.20.8.55' }, { name: 'x', type: 'WINS', value: null },
      { name: '_ldap._tcp.dc', type: 'SRV', ttl: 600, value: 'dc1.school.local.', priority: 0, weight: 100, port: 389 }] },
    { name: '8.20.10.in-addr.arpa', type: 'Primary', reverse: true, servers: [], records: [] },
    { name: 'partner.example', type: 'Forwarder', reverse: false, servers: ['192.0.2.1', '192.0.2.2'], records: [] }] },
  ...more,
});

test('a DHCP network comes over with what Windows knows about it', () => {
  const [s] = read(file()).subnets;
  assert.equal(s.error, null);
  assert.deepEqual([s.subnet, s.gateway, s.domainName, s.leaseSeconds, s.excluded], ['10.20.8.0/22', '10.20.8.1', 'school.local', 28800, ['10.20.9.0-10.20.9.15']]);
  assert.deepEqual(s.options.map(o => [o.name, o.data]).sort(), [['boot-file-name', String.raw`\\\\srv\\x64\\a\,b.com`],
    ['ntp-servers', '10.20.0.10'], ['vendor-encapsulated-options', '01040a140005']]);
  assert.deepEqual(s.reservations, [{ ip: '10.20.9.5', mac: 'aa:bb:cc:00:00:10', hostname: 'Library-Copier', notes: 'Library Copier - 2nd floor' }]);
  assert.deepEqual(s.leases, [{ ip: '10.20.8.77', mac: 'aa:bb:cc:00:00:77', hostname: 'cb-77', expires: 1893456000 }]);
});

test('whatever is left behind is said', () => {
  const notes = read(file()).subnets[0].notes.join('\n');
  for (const expected of [/policy "UEFI"/, /Option 252/, /10\.20\.8\.30 \(odd\).*MAC/, /has policies here/]) assert.match(notes, expected);
  assert.doesNotMatch(notes, /Option 51|Option 6 /);
});

test('devices use ClassGuard for DNS unless the Windows servers are kept', () => {
  assert.deepEqual(read(file()).subnets[0].dnsServers, []);
  assert.deepEqual(read(file(), { dns: 'windows' }).subnets[0].dnsServers, ['10.20.0.10', '10.20.0.11']);
});

test('networks that cannot work are refused', () => {
  const one = (more) => read(file({ dhcp: { scopes: [scope(more)], options: [] } })).subnets[0];
  assert.match(one({ mask: '' }).error, /which addresses/);
  assert.match(one({ exclusions: [{ start: '10.20.8.0', end: '10.20.11.255' }] }).error, /excluded/);
  assert.equal(one({ leaseSeconds: 922337203685 }).leaseSeconds, 30 * 86400);
});

test('DNS zones, reverse zones and forward zones', () => {
  const plan = read(file());
  assert.deepEqual(plan.zones.map(z => [z.name, z.reverse, z.records.length, !!z.error]), [['school.local', false, 3, false], ['8.20.10.in-addr.arpa', true, 0, true]]);
  assert.deepEqual(plan.zones[0].records[2], { name: '_ldap._tcp.dc', type: 'SRV', value: 'dc1.school.local', ttl: 600, priority: 0, weight: 100, port: 389 });
  assert.match(plan.zones[0].notes[0], /1 record of the type WINS/);
  assert.deepEqual(read(file(), { dynamic: false }).zones[0].records.map(r => r.name), ['dc1', '_ldap._tcp.dc']);
  assert.deepEqual(plan.forwardZones[0].servers, ['192.0.2.1', '192.0.2.2']);
});

test('other files are refused', () => {
  assert.throws(() => read({}), /not a file/);
  assert.throws(() => read(file({ version: 2 })), /newer/);
});

test('excluded addresses are cut out of the pool', () => {
  const pools = (excluded_ranges) => dbRowToKeaSubnet({ kea_subnet_id: 1, subnet: '10.0.0.0/24', pool_start: '10.0.0.10', pool_end: '10.0.0.99', excluded_ranges }).pools.map(p => p.pool);
  assert.deepEqual(pools([]), ['10.0.0.10 - 10.0.0.99']);
  assert.deepEqual(pools(['10.0.0.20-10.0.0.29', '10.0.0.99', '10.0.0.1-10.0.0.10']), ['10.0.0.11 - 10.0.0.19', '10.0.0.30 - 10.0.0.98']);
  assert.equal(ipv4.parseRange('10.0.0.9-10.0.0.5'), null);
  assert.equal(ipv4.prefixOf('255.255.0.255'), null);
});
