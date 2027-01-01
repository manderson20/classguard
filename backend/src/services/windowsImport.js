// Windows Import: brings DHCP networks, DNS zones and forward zones over from a
// Windows server's export (see windowsExport.js). What it creates is off until
// someone turns it on, and nothing that is already on, or that someone made in
// ClassGuard, is ever changed.
const { pool } = require('../db');
const redis = require('../redis');
const ipv4 = require('./ipv4');
const kea  = require('./kea');
const windowsExport = require('./windowsExport');
const dhcpKeaSync   = require('./dhcpKeaSync');
const dhcpIpamSync  = require('./dhcpIpamSync');
const { rebuildCache } = require('./localDnsCache');

// 'new'     not in ClassGuard yet
// 'update'  imported before and still off: importing again replaces it
// 'on'      already in use
// 'here'    made in ClassGuard, and off
const stateOf = (row) => (!row ? 'new' : row.is_active ? 'on' : row.windows_import ? 'update' : 'here');

async function compare(plan) {
  const [{ rows: subnets }, { rows: zones }, { rows: forwards }] = await Promise.all([
    pool.query('SELECT subnet::text, label, is_active, windows_import FROM dhcp_subnets'),
    pool.query('SELECT name, is_active, windows_import FROM dns_zones'),
    pool.query('SELECT domain, is_active, windows_import FROM dns_forward_zones'),
  ]);
  for (const s of plan.subnets) {
    s.state = stateOf(subnets.find(x => x.subnet === s.subnet));
    if (s.error || !s.subnet) continue;
    const mine  = ipv4.rangeOf(s.subnet);
    const other = subnets.find((x) => {
      const r = ipv4.rangeOf(x.subnet);
      return x.subnet !== s.subnet && r.first <= mine.last && r.last >= mine.first;
    });
    if (other) s.error = `It overlaps with ${other.label || other.subnet} (${other.subnet}), which is already in ClassGuard.`;
  }
  for (const z of plan.zones) {
    z.state = stateOf(zones.find(x => x.name === z.name));
    if (z.state !== 'on' && forwards.some(f => f.domain === z.name && f.is_active)) {
      z.notes.push('ClassGuard forwards this domain to other DNS servers now. Once this zone is on, ClassGuard answers by itself.');
    }
  }
  for (const f of plan.forwardZones) f.state = stateOf(forwards.find(x => x.domain === f.name));
  return plan;
}

const selectable = (item) => !item.error && (item.state === 'new' || item.state === 'update');

async function saveSubnet(client, s, { on, userId }) {
  const values = [s.subnet, s.label, s.poolStart, s.poolEnd, s.excluded, s.gateway, s.dnsServers.length ? s.dnsServers : null,
    s.domainName, s.leaseSeconds, s.notes.join('\n') || null, on];
  let { rows: [row] } = await client.query(
    `UPDATE dhcp_subnets SET label=$2, pool_start=$3, pool_end=$4, excluded_ranges=$5, gateway=$6, dns_servers=$7,
       domain_name=$8, lease_time_seconds=$9, valid_lifetime_seconds=$9, notes=$10, is_active=$11, updated_at=NOW()
     WHERE subnet = $1 AND windows_import AND NOT is_active RETURNING *`, values);
  if (!row) {
    ({ rows: [row] } = await client.query(
      `INSERT INTO dhcp_subnets (kea_subnet_id, subnet, label, pool_start, pool_end, excluded_ranges, gateway, dns_servers,
         domain_name, lease_time_seconds, valid_lifetime_seconds, notes, is_active, windows_import, created_by)
       SELECT COALESCE(MAX(kea_subnet_id), 0) + 1, $1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$11,true,$12 FROM dhcp_subnets
       RETURNING *`, [...values, userId]));
  }
  await client.query('DELETE FROM dhcp_options WHERE dhcp_subnet_id = $1', [row.id]);
  await client.query('DELETE FROM dhcp_reservations WHERE subnet_id = $1', [row.id]);
  for (const o of s.options) {
    await client.query(
      `INSERT INTO dhcp_options (scope, dhcp_subnet_id, option_code, option_name, option_label, option_data, created_by)
       VALUES ('subnet',$1,$2,$3,$4,$5,$6)`, [row.id, o.code, o.name, o.label, o.data, userId]);
  }
  await client.query(
    `INSERT INTO dhcp_reservations (subnet_id, mac_address, ip_address, hostname, notes, created_by)
     SELECT $1, r.mac, r.ip, r.hostname, r.notes, $2
     FROM jsonb_to_recordset($3::jsonb) AS r(mac macaddr, ip inet, hostname text, notes text)`,
    [row.id, userId, JSON.stringify(s.reservations)]);
  return row;
}

async function saveZone(client, z, { on, computer }) {
  const { rows: [row] } = await client.query(
    `INSERT INTO dns_zones (name, type, description, is_active, windows_import) VALUES ($1,$2,$3,$4,true)
     ON CONFLICT (name) DO UPDATE SET type = EXCLUDED.type, is_active = EXCLUDED.is_active, updated_at = NOW()
     RETURNING id`, [z.name, z.reverse ? 'reverse' : 'forward', `From Windows server ${computer}`, on]);
  await client.query('DELETE FROM dns_zone_records WHERE zone_id = $1', [row.id]);
  await client.query(
    `INSERT INTO dns_zone_records (zone_id, name, type, value, ttl, priority, weight, port)
     SELECT $1, r.name, r.type, r.value, r.ttl, r.priority, r.weight, r.port
     FROM jsonb_to_recordset($2::jsonb) AS r(name text, type text, value text, ttl int, priority int, weight int, port int)`,
    [row.id, JSON.stringify(z.records)]);
}

async function saveForwardZone(client, f, { on, computer }) {
  await client.query(
    `INSERT INTO dns_forward_zones (domain, forward_to, forward_to_backup, description, is_active, windows_import)
     VALUES ($1,$2,$3,$4,$5,true)
     ON CONFLICT (domain) DO UPDATE SET forward_to = EXCLUDED.forward_to, forward_to_backup = EXCLUDED.forward_to_backup,
       is_active = EXCLUDED.is_active`,
    [f.name, f.servers[0], f.servers.slice(1), `From Windows server ${computer}`, on]);
}

// What the DHCP server says about these subnets as if they were on, or null
// when it accepts them. It refuses everything, also what runs now, over one
// value it doesn't like, so this is asked before anything is saved.
async function keaProblem(client) {
  try {
    await kea.testSubnets(await dhcpKeaSync.buildSubnets(client));
    return null;
  } catch (err) {
    return err.unreachable
      ? "The DHCP server doesn't answer, so these networks can't be turned on now."
      : `The DHCP server does not accept these networks. ${err.message}`;
  }
}

async function preview(file, choices) {
  const plan = await compare(windowsExport.read(file, choices));
  const subnets = plan.subnets.filter(selectable);
  if (subnets.length) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const s of subnets) await saveSubnet(client, s, { on: true, userId: null });
      plan.keaProblem = await keaProblem(client);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }
  return plan;
}

// picked: { subnets, zones, forwardZones }, lists of keys from the preview
async function run(file, choices, picked, { turnOn = false, userId }) {
  const plan = await compare(windowsExport.read(file, choices));
  const pick = (kind) => {
    const keys = new Set(picked[kind] || []);
    const items = plan[kind].filter(i => keys.has(i.key));
    const blocked = items.find(i => !selectable(i));
    if (blocked || items.length !== keys.size) {
      throw Object.assign(new Error(`${blocked?.label || blocked?.name || 'Something you picked'} can't be imported any more. Look at the preview again.`), { status: 409 });
    }
    return items;
  };
  const subnets = pick('subnets'), zones = pick('zones'), forwardZones = pick('forwardZones');
  const how = { on: turnOn, userId, computer: plan.computer };
  const rows = [];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const s of subnets) rows.push(await saveSubnet(client, s, how));
    for (const z of zones) await saveZone(client, z, how);
    for (const f of forwardZones) await saveForwardZone(client, f, how);
    if (turnOn && rows.length) {
      const problem = await keaProblem(client);
      if (problem) throw Object.assign(new Error(`Nothing was changed. ${problem}`), { status: 409 });
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const result = { turnedOn: turnOn, subnets: rows.length, zones: zones.length, forwardZones: forwardZones.length, leases: 0, warnings: [] };
  if (!turnOn) return result;

  if (zones.length) await rebuildCache();
  if (forwardZones.length) await redis.del('classguard:forward-zones').catch(() => {});
  if (rows.length) {
    try {
      await dhcpKeaSync.run();
    } catch (err) {
      await pool.query('UPDATE dhcp_subnets SET is_active = false WHERE id = ANY($1)', [rows.map(r => r.id)]);
      result.warnings.push(`The DHCP networks were imported but are still off, because the DHCP server did not take them. ${err.message}`);
      result.subnets = 0;
      return result;
    }
    for (const [i, row] of rows.entries()) {
      result.leases += await addLeases(subnets[i], row);
      try {
        await dhcpIpamSync.syncSubnetToIpam(row);
        const { rows: reserved } = await pool.query('SELECT * FROM dhcp_reservations WHERE subnet_id = $1', [row.id]);
        for (const r of reserved) await dhcpIpamSync.syncReservationToIpam(r);
      } catch (err) {
        result.warnings.push(`IP Address Management was not updated for ${row.subnet}: ${err.message}`);
      }
    }
    if (result.leases) await dhcpKeaSync.copyLeasesAgain();
    const expected = subnets.reduce((n, s) => n + s.leases.filter(current).length, 0);
    if (result.leases < expected) result.warnings.push(`${expected - result.leases} addresses that devices use now could not be copied. ClassGuard may give them to another device.`);
  }
  return result;
}

const current = (lease) => lease.expires > Date.now() / 1000;

// The addresses Windows has given out, so that ClassGuard doesn't give the same
// ones to other devices. → how many were copied
async function addLeases(s, row) {
  let added = 0;
  const waiting = s.leases.filter(current);
  while (waiting.length) {
    const done = await Promise.allSettled(waiting.splice(0, 20).map(l => kea.saveLease({
      ip: l.ip, mac: l.mac, subnetId: row.kea_subnet_id, hostname: l.hostname, expires: l.expires, seconds: s.leaseSeconds,
    })));
    added += done.filter(d => d.status === 'fulfilled').length;
  }
  return added;
}

module.exports = { preview, run };
