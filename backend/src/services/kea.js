const axios  = require('axios');
const config = require('../config');
const ipv4   = require('./ipv4');

const KEA_URL = () => config.kea.controlAgentUrl;

// ---------------------------------------------------------------------------
// Core Kea Control Agent request
// ---------------------------------------------------------------------------
// Leave `args` out for "everything": Kea reads an empty list of subnets as
// "no subnets".
async function keaCommand(command, service, args) {
  const body = { command, service: [service], ...(args ? { arguments: args } : {}) };

  let data;
  try {
    const res = await axios.post(KEA_URL(), body, {
      headers:  { 'Content-Type': 'application/json' },
      timeout:  10_000,
    });
    data = res.data;
  } catch (err) {
    throw Object.assign(new Error(`Kea request failed (${command}): ${err.message}`, { cause: err }), { unreachable: true });
  }

  // Kea returns an array; the first element carries the result for our service
  const response = Array.isArray(data) ? data[0] : data;
  if (!response || response.result === undefined) {
    throw new Error(`Unexpected Kea response for ${command}`);
  }

  if (response.result !== 0 && response.result !== 3) {
    // result 3 = empty (not an error for get commands)
    throw new Error(`Kea ${command} failed: ${response.text || JSON.stringify(response)}`);
  }

  return response;
}

// A device told to use 127.0.0.1 or ::1 for DNS asks itself and gets nowhere.
const withoutLoopback = (addresses) =>
  (addresses || []).map(String).filter(a => !/^127\./.test(a) && !/^::1(\/|$)/.test(a));

// ---------------------------------------------------------------------------
// Convert a dhcp_subnets DB row (+ its reservations) to a Kea subnet4 object.
// options: array of dhcp_options rows (global merged with per-subnet)
// server:  this server's own address and the DNS servers to hand out when none
//          are set, from services/serverAddresses.js
//
// Deliberately NOT using subnet4-add/-update/-del or reservation-add/-del —
// those require the subnet_cmds/host_cmds hook libraries, which are ISC
// commercial-only ("Kea Premium") and not available to us. Free Kea fully
// supports subnets and host reservations as plain config-file structures —
// just not as incremental runtime commands — so the whole subnet4 array
// (reservations embedded per-subnet) gets rebuilt and pushed via config-set
// instead, which is a core command available without any hooks.
// ---------------------------------------------------------------------------
function poolsOf(row) {
  const whole = ipv4.parseRange(`${row.pool_start}-${row.pool_end}`);
  const excluded = (row.excluded_ranges || []).map(ipv4.parseRange).filter(Boolean);
  if (!whole || !excluded.length) return [{ pool: `${row.pool_start} - ${row.pool_end}` }];
  return ipv4.without(whole, excluded).map(p => ({ pool: `${ipv4.toIp(p.first)} - ${ipv4.toIp(p.last)}` }));
}

// Option 43 is a string of bytes that each vendor fills in its own way.
const optionData = (name, data) => (
  name === 'vendor-encapsulated-options' ? { name, data, 'csv-format': false } : { name, data });

function dbRowToKeaSubnet(row, options = [], reservations = [], server = {}) {
  const subnet4 = {
    id:               row.kea_subnet_id,
    subnet:           row.subnet,
    'valid-lifetime': row.valid_lifetime_seconds || row.lease_time_seconds || 86400,
    pools: poolsOf(row),
    'option-data':    [],
  };

  // First-class fields (always included if set)
  if (row.gateway) {
    subnet4['option-data'].push({ name: 'routers', data: String(row.gateway) });
  }
  const dnsServers = withoutLoopback(row.dns_servers);
  if (dnsServers.length) {
    subnet4['option-data'].push({ name: 'domain-name-servers', data: dnsServers.join(', ') });
  }
  if (row.domain_name) {
    subnet4['option-data'].push({ name: 'domain-name', data: row.domain_name });
  }

  // Extra options from dhcp_options table (per-subnet overrides global for same name)
  const seen = new Set(subnet4['option-data'].map(o => o.name));
  for (const opt of options) {
    if (!opt.is_active) continue;
    if (seen.has(opt.option_name)) continue; // first-class fields take priority
    subnet4['option-data'].push(optionData(opt.option_name, opt.option_data));
    seen.add(opt.option_name);
  }

  if (server.dnsServers?.length && !seen.has('domain-name-servers')) {
    subnet4['option-data'].push({ name: 'domain-name-servers', data: server.dnsServers.join(', ') });
  }
  // Kea would name its address inside Docker, which no device can reach to renew.
  if (server.address && !seen.has('dhcp-server-identifier')) {
    subnet4['option-data'].push({ name: 'dhcp-server-identifier', data: server.address });
  }

  if (reservations.length) {
    subnet4.reservations = reservations.map(r => ({
      'hw-address': r.mac_address,
      'ip-address': r.ip_address,
      ...(r.hostname ? { hostname: r.hostname } : {}),
    }));
  }

  return subnet4;
}

// ---------------------------------------------------------------------------
// Fetch Kea's full current running config (so we only replace subnet4,
// not clobber hooks-libraries/lease-database/control-socket/etc).
// ---------------------------------------------------------------------------
async function getRunningConfig() {
  const res = await keaCommand('config-get', 'dhcp4', {});
  return res.arguments;
}

// ---------------------------------------------------------------------------
// Replace the entire subnet4 list (each entry carries its own reservations)
// in one shot via config-set, then config-write to persist to disk.
// config-write is best-effort — it only survives until the next container
// recreate anyway, which is why scheduler.js also re-runs this periodically.
// ---------------------------------------------------------------------------
// Kea starts without subnets and refuses to renew an address that is in none of
// them, and then the device drops its connection. So the configuration files have
// it listen to nobody, until it has its subnets. Silence is harmless: the device
// keeps its address and asks again later.
const listen = (running, subnets) => ({ ...running['interfaces-config'], interfaces: subnets.length ? ['*'] : [] });
const isListening = (running) => running['interfaces-config']?.interfaces?.length > 0;

async function applySubnets(subnet4) {
  const { Dhcp4 } = await getRunningConfig();
  await keaCommand('config-set', 'dhcp4', { Dhcp4: { ...Dhcp4, subnet4, 'interfaces-config': listen(Dhcp4, subnet4) } });
  try { await keaCommand('config-write', 'dhcp4', {}); } catch { /* best-effort */ }
}

// Asks Kea whether it would take these subnets, without using them. Throws with
// Kea's own words when it wouldn't.
async function testSubnets(subnet4) {
  const current = await getRunningConfig();
  await keaCommand('config-test', 'dhcp4', { Dhcp4: { ...current.Dhcp4, subnet4 } });
}

// ---------------------------------------------------------------------------
// Leases
// ---------------------------------------------------------------------------
// Kea says when a lease was last renewed and how long it lasts; callers want to
// know when it ends. 'hw-addr' is the name the DHCP pages use.
function readLease(lease) {
  return {
    ...lease,
    ...(lease['hw-address'] ? { 'hw-addr': lease['hw-address'] } : {}),
    ...(Number.isFinite(lease.cltt) && Number.isFinite(lease['valid-lft'])
      ? { expire: lease.cltt + lease['valid-lft'] } : {}),
  };
}

// keaSubnetId: only that subnet's leases.
async function getLeases(keaSubnetId) {
  const res = await keaCommand('lease4-get-all', 'dhcp4', keaSubnetId ? { subnets: [keaSubnetId] } : undefined);
  return (res.arguments?.leases ?? []).map(readLease);
}

async function getLease(ip) {
  // lease4-get's query-by-address param is 'ip-address' (not 'ip'/'op-type'
  // — those aren't recognized params at all), and a found lease's fields
  // sit directly on `arguments`, not nested under an `arguments.lease` key.
  const res = await keaCommand('lease4-get', 'dhcp4', { 'ip-address': ip });
  return res.arguments ?? null;
}

// Writes down a lease that another DHCP server gave out. expires: epoch seconds
async function saveLease({ ip, mac, subnetId, hostname, expires, seconds }) {
  await keaCommand('lease4-update', 'dhcp4', {
    'ip-address': ip, 'hw-address': mac, 'subnet-id': subnetId, 'valid-lft': seconds, expire: expires,
    ...(hostname ? { hostname } : {}), 'force-create': true,
  });
}

async function deleteLease(ip) {
  await keaCommand('lease4-del', 'dhcp4', { 'ip-address': ip });
}

// ---------------------------------------------------------------------------
// Pool utilization stats
// ---------------------------------------------------------------------------
// stat-lease4-get/stat-lease6-get don't return plain row objects — they
// return a columnar result-set ({ columns: [...], rows: [[...], [...]] })
// that has to be zipped back into objects before consumers can key off
// column names like 'subnet-id'/'total-addresses'.
function decodeResultSet(res) {
  const resultSet = res.arguments?.['result-set'];
  if (!resultSet) return [];
  const { columns = [], rows = [] } = resultSet;
  return rows.map(row => Object.fromEntries(columns.map((col, i) => [col, row[i]])));
}

async function getStats() {
  const res = await keaCommand('stat-lease4-get', 'dhcp4');
  return decodeResultSet(res);
}

// ---------------------------------------------------------------------------
// HA heartbeat — checks all configured node URLs
// ---------------------------------------------------------------------------
async function getHAStatus() {
  const nodeUrls = config.kea.nodeUrls;

  if (!nodeUrls.length) {
    return { ha: false, message: 'No DHCP_NODE_URLS configured', nodes: [] };
  }

  const results = await Promise.allSettled(
    nodeUrls.map(async (url) => {
      const body = {
        command:   'ha-heartbeat',
        service:   ['dhcp4'],
        arguments: {},
      };
      const res = await axios.post(url, body, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 5_000,
      });
      const data = Array.isArray(res.data) ? res.data[0] : res.data;
      return { url, result: data.result, text: data.text, state: data.arguments?.state };
    })
  );

  const nodes = results.map((r, i) =>
    r.status === 'fulfilled'
      ? r.value
      : { url: nodeUrls[i], result: -1, text: r.reason?.message ?? 'unreachable' }
  );

  return { ha: true, nodes };
}

// ---------------------------------------------------------------------------
// DHCPv6 — mirrors the v4 functions above, targeting the 'dhcp6' service.
// Key differences from v4:
//   - subnet6 uses 'preferred-lifetime' in addition to 'valid-lifetime'
//   - DNS option name is 'dns-servers' (code 23), not 'domain-name-servers'
//   - Reservations use 'duid' + 'ip-addresses' (array), not 'hw-address'
//   - No 'routers' option (IPv6 routing is via RA, not DHCP)
// ---------------------------------------------------------------------------
function dbRowToKeaSubnet6(row, options = [], reservations = []) {
  const subnet6 = {
    id:                   row.kea_subnet_id,
    subnet:               row.subnet,
    'preferred-lifetime': row.preferred_lifetime_seconds || 43200,
    'valid-lifetime':     row.valid_lifetime_seconds || 86400,
    pools: [{ pool: `${row.pool_start} - ${row.pool_end}` }],
    'option-data':        [],
  };

  const dnsServers = withoutLoopback(row.dns_servers);
  if (dnsServers.length) {
    subnet6['option-data'].push({ name: 'dns-servers', data: dnsServers.join(', ') });
  }
  if (row.domain_name) {
    subnet6['option-data'].push({ name: 'domain-search', data: row.domain_name });
  }

  const seen = new Set(subnet6['option-data'].map(o => o.name));
  for (const opt of options) {
    if (!opt.is_active) continue;
    if (seen.has(opt.option_name)) continue;
    subnet6['option-data'].push({ name: opt.option_name, data: opt.option_data });
    seen.add(opt.option_name);
  }

  if (reservations.length) {
    subnet6.reservations = reservations.map(r => ({
      duid:           r.duid,
      'ip-addresses': [r.ip_address],
      ...(r.hostname ? { hostname: r.hostname } : {}),
    }));
  }

  return subnet6;
}

async function getRunningConfig6() {
  const res = await keaCommand('config-get', 'dhcp6', {});
  return res.arguments;
}

async function applySubnets6(subnet6) {
  const { Dhcp6 } = await getRunningConfig6();
  await keaCommand('config-set', 'dhcp6', { Dhcp6: { ...Dhcp6, subnet6, 'interfaces-config': listen(Dhcp6, subnet6) } });
  try { await keaCommand('config-write', 'dhcp6', {}); } catch { /* best-effort */ }
}

async function getLeases6() {
  const res = await keaCommand('lease6-get-all', 'dhcp6');
  return (res.arguments?.leases ?? []).map(readLease);
}

async function getLease6(ip) {
  // Same fix as getLease() above: 'ip-address' is the real param name, and
  // the lease fields sit directly on `arguments`.
  const res = await keaCommand('lease6-get', 'dhcp6', { 'ip-address': ip });
  return res.arguments ?? null;
}

async function deleteLease6(ip) {
  await keaCommand('lease6-del', 'dhcp6', { 'ip-address': ip });
}

async function getStats6() {
  const res = await keaCommand('stat-lease6-get', 'dhcp6');
  return decodeResultSet(res);
}

module.exports = {
  keaCommand,
  dbRowToKeaSubnet,
  getRunningConfig,
  applySubnets,
  isListening,
  testSubnets,
  getLeases,
  getLease,
  deleteLease,
  saveLease,
  getStats,
  getHAStatus,
  dbRowToKeaSubnet6,
  getRunningConfig6,
  applySubnets6,
  getLeases6,
  getLease6,
  deleteLease6,
  getStats6,
};
