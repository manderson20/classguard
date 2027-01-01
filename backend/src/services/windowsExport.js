// Reads the file that frontend/src/assets/windows-export.ps1 makes on a Windows
// server, and turns it into ClassGuard's own subnets, zones and forward zones.
// Touches no database. Everything that can't be carried over is said in `notes`.
const ipv4 = require('./ipv4');

const MAX_LEASE = 30 * 86400;
const text = (v) => String(v ?? '').trim();
const noDot = (v) => text(v).replace(/\.$/, '');
const addresses = (values) => values.flatMap(v => text(v).split(/[,\s]+/)).filter(ipv4.isIp);
// Kea splits values at commas, and reads "\\" as one backslash
const words = (values) => values.map(v => text(v).replace(/[\\,]/g, '\\$&')).join('');
const number = (values) => (Number.isFinite(Number(values[0])) && text(values[0]) ? String(Number(values[0])) : '');
const addressList = (values) => addresses(values).join(', ');
const bytes = (values) => {
  const all = values.flatMap(v => text(v).split(/[,\s]+/)).filter(Boolean).map(Number);
  return all.length && all.every(n => Number.isInteger(n) && n >= 0 && n < 256)
    ? all.map(n => n.toString(16).padStart(2, '0')).join('') : '';
};

// DHCP options by number: the name Kea uses, and how Windows' value is written.
const OPTIONS = {
  2:  ['time-offset', number],
  4:  ['time-servers', addressList],
  7:  ['log-servers', addressList],
  42: ['ntp-servers', addressList],
  43: ['vendor-encapsulated-options', bytes],
  44: ['netbios-name-servers', addressList],
  46: ['netbios-node-type', number],
  60: ['vendor-class-identifier', words],
  66: ['tftp-server-name', words],
  67: ['boot-file-name', words],
};
// Windows keeps these itself (mask, lease times, its own DNS updates), or they
// have their own place on a subnet (router, DNS servers, domain).
const OWN_PLACE = new Set([1, 3, 6, 15, 51, 58, 59, 81]);

function macOf(clientId) {
  const hex = text(clientId).replace(/[^0-9a-f]/gi, '').toLowerCase();
  return hex.length === 12 ? hex.match(/../g).join(':') : null;
}

function hostname(name) {
  return noDot(name).replace(/[^A-Za-z0-9.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 253) || null;
}

function readOptions(own, server, notes) {
  const found = new Map();
  for (const option of [...(server || []), ...(own || [])]) { // the scope's own win
    if (option.policy || option.vendorClass || option.userClass) {
      if (own?.includes(option)) {
        notes.push(`Option ${option.id} (${option.name}) only applies to ${option.policy ? `the policy "${option.policy}"` : 'some devices'} and is not copied.`);
      }
      continue;
    }
    found.set(Number(option.id), option);
  }
  const value = (id) => found.get(id)?.value || [];
  const options = [];
  for (const [id, option] of found) {
    if (OWN_PLACE.has(id)) continue;
    const [name, write] = OPTIONS[id] || [];
    const data = name && write(option.value || []);
    if (data) options.push({ code: id, name, label: text(option.name).slice(0, 100), data });
    else notes.push(`Option ${id} (${option.name}) is not copied. Add it under DHCP > Options if devices need it.`);
  }
  return { gateway: addresses(value(3))[0] || null, routers: addresses(value(3)).length,
    dnsServers: addresses(value(6)), domainName: noDot(value(15)[0]) || null, options };
}

function readScope(scope, server, { dns }) {
  const notes  = [];
  const prefix = ipv4.prefixOf(scope.mask);
  const pool   = ipv4.parseRange(`${scope.start}-${scope.end}`);
  if (prefix === null || !ipv4.isIp(scope.scopeId) || !pool) {
    return { key: text(scope.scopeId), label: text(scope.name), error: 'The file does not say which addresses this network uses.' };
  }
  const subnet = `${scope.scopeId}/${prefix}`;
  const { first, last } = ipv4.rangeOf(subnet);
  const inside = (ip) => ipv4.isIp(ip) && ipv4.toNumber(ip) >= first && ipv4.toNumber(ip) <= last;

  const excluded = (scope.exclusions || []).map(e => ipv4.parseRange(`${e.start}-${e.end}`)).filter(Boolean);
  const o = readOptions(scope.options, server.options, notes);
  if (!o.gateway) notes.push('No router is set, so devices would only reach their own network.');
  if (o.routers > 1) notes.push(`Windows has ${o.routers} routers here. ClassGuard uses the first, ${o.gateway}.`);

  let lease = Math.round(Number(scope.leaseSeconds)) || 86400;
  if (lease > 365 * 86400) {
    lease = MAX_LEASE;
    notes.push('Addresses never expire in Windows. ClassGuard uses 30 days.');
  }

  const reservations = [];
  const macs = new Set();
  for (const r of scope.reservations || []) {
    const mac  = macOf(r.clientId);
    const name = text(r.name);
    if (!mac || !inside(r.ip) || macs.has(mac)) {
      notes.push(`The reservation for ${r.ip}${name ? ` (${name})` : ''} is not copied: ${!mac ? 'it has no normal MAC address' : macs.has(mac) ? 'its MAC address has another one here' : 'it is outside this network'}.`);
      continue;
    }
    macs.add(mac);
    if (r.options?.some(x => !OWN_PLACE.has(Number(x.id)) || [3, 6, 15].includes(Number(x.id)))) {
      notes.push(`The reservation for ${r.ip}${name ? ` (${name})` : ''} has its own options, which are not copied.`);
    }
    const host = hostname(name);
    reservations.push({ ip: r.ip, mac, hostname: host,
      notes: [host === noDot(name) ? '' : name, text(r.description)].filter(Boolean).join(' - ') || null });
  }

  const leases = (scope.leases || []).flatMap((l) => {
    const mac = macOf(l.clientId);
    const expires = Date.parse(l.expires) / 1000;
    return l.state === 'Active' && mac && inside(l.ip) && expires ? [{ ip: l.ip, mac, hostname: hostname(l.name), expires: Math.floor(expires) }] : [];
  });

  if (scope.policies?.length) notes.push(`Windows has policies here (${scope.policies.join(', ')}). ClassGuard has nothing like them, so check whether you still need them.`);
  if (text(scope.superscope)) notes.push(`This network shares a wire with others (superscope "${scope.superscope}"). ClassGuard treats each network separately, so test it before you rely on it.`);

  return {
    key: subnet, subnet, label: text(scope.name) || subnet, onInWindows: scope.state === 'Active',
    poolStart: scope.start, poolEnd: scope.end, excluded: excluded.map(ipv4.writeRange),
    gateway: o.gateway, domainName: o.domainName, leaseSeconds: lease,
    dnsServers: dns === 'windows' ? o.dnsServers : [], windowsDnsServers: o.dnsServers,
    options: o.options, reservations, leases, notes,
    error: ipv4.without(pool, excluded).length ? null : 'Every address is excluded in Windows, so there is nothing to give out.',
  };
}

const RECORD_TYPES = new Set(['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'PTR', 'SRV', 'NS']);

function readZone(zone, { dynamic }) {
  const notes = [];
  const skipped = {};
  const records = new Map();
  let registered = 0;
  for (const r of zone.records || []) {
    if (r.type === 'SOA') continue;
    const value = r.type === 'TXT' ? text(r.value) : noDot(r.value).toLowerCase();
    if (!RECORD_TYPES.has(r.type) || !value) { skipped[r.type] = (skipped[r.type] || 0) + 1; continue; }
    if (r.dynamic) {
      registered++;
      if (!dynamic) continue;
    }
    const name = noDot(r.name).toLowerCase() || '@';
    records.set(`${name} ${r.type} ${value}`, {
      name, type: r.type, value, ttl: Math.min(Math.max(Number(r.ttl) || 300, 60), 86400),
      priority: r.priority ?? null, weight: r.weight ?? null, port: r.port ?? null,
    });
  }
  for (const [type, n] of Object.entries(skipped)) notes.push(`${n} ${n === 1 ? 'record' : 'records'} of the type ${type} can't be copied.`);
  const name = noDot(zone.name).toLowerCase();
  return { key: name, name, reverse: !!zone.reverse, registered, records: [...records.values()], notes,
    error: records.size ? null : 'This zone has no records to copy.' };
}

function read(file, choices = {}) {
  if (file?.format !== 'classguard-windows-export') throw new Error('This is not a file from the ClassGuard script for Windows.');
  if (file.version !== 1) throw new Error('This file comes from a newer version of the script. Update ClassGuard first.');
  const { dns = 'classguard', dynamic = true } = choices;
  const zones = file.dns?.zones || [];
  const notes = [...(file.problems || []).map(p => `Windows could not read everything. ${p}`)];
  if (file.dhcp?.allowFilter) notes.push('Windows only gives addresses to devices on its allow list. ClassGuard gives them to every device.');
  if (file.dhcp?.denyFilter) notes.push('Windows refuses addresses to devices on its deny list. That list is not copied.');
  if (file.dhcp?.ipv6Scopes) notes.push(`Windows also has ${file.dhcp.ipv6Scopes} IPv6 networks. They are not copied.`);
  if (file.dns?.forwarders?.length) {
    notes.push(`Windows sends outside lookups to ${file.dns.forwarders.join(', ')}. ClassGuard uses the servers in its own DNS settings.`);
  }
  return {
    computer: text(file.computer), created: file.created || null, notes,
    subnets: (file.dhcp?.scopes || []).map(s => readScope(s, file.dhcp, { dns })),
    zones: zones.filter(z => z.type === 'Primary' || z.type === 'Secondary').map(z => readZone(z, { dynamic })),
    forwardZones: zones.filter(z => z.type === 'Forwarder' || z.type === 'Stub').map((z) => {
      const servers = addresses(z.servers || []);
      const name = noDot(z.name).toLowerCase();
      return { key: name, name, servers, notes: [], error: servers.length ? null : 'Windows has no IPv4 address for its servers.' };
    }),
  };
}

module.exports = { read };
