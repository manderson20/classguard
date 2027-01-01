// Which servers may copy this one's database: the lines at the end of pg_hba.conf.
//
// The file has the fixed rules, then a marker, then one line for each server.
// PostgreSQL 15 can't include a second file (added in 16), so both are in one
// file, which the api and postgres containers share. Joining and removing a
// server change it at once, and keepUp() makes it follow the cluster.
const fs     = require('fs');
const dns    = require('dns').promises;
const net    = require('net');
const config = require('../config');
const { pool } = require('../db');

const FILE   = process.env.PG_HBA_FILE || '/app/pg_hba.conf';
const MARKER = '# --- CLASSGUARD REPLICATION ENTRIES (auto-managed, do not edit below) ---';

// The same as infrastructure/postgres/pg_hba.conf.
const BASE = `# ClassGuard PostgreSQL client authentication
# Managed by ClassGuard — the replication entries at the bottom are
# updated automatically by the API on node join/delete.

# Unix socket — trust for local tools (pg_isready, psql from containers)
local   all             all                                     trust

# IPv4/IPv6 localhost — trust (same-host API and migration containers)
host    all             all             127.0.0.1/32            trust
host    all             all             ::1/128                 trust

# Local replication — trust (pg_basebackup running on the same host)
local   replication     all                                     trust
host    replication     all             127.0.0.1/32            trust
host    replication     all             ::1/128                 trust

# All other TCP connections require scram-sha-256
host    all             all             all                     scram-sha-256

${MARKER}
`;

// Written in place: postgres only sees changes to the file it has open.
const write = (ips) => fs.writeFileSync(FILE, BASE + ips.map(ip => `hostssl replication replicator ${ip}/32 scram-sha-256\n`).join(''));

// The addresses in the file, or none on a server without Docker.
function copiers() {
  let text;
  try { text = fs.readFileSync(FILE, 'utf8'); } catch { return []; }
  return [...new Set([...text.matchAll(/^hostssl\s+replication\s+replicator\s+([\d.]+)\/32/gm)].map(m => m[1]))];
}

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return null; } };
const addressOf = async (host) => (net.isIPv4(host) ? host : (await dns.lookup(host, { family: 4 })).address);

async function reload() {
  try {
    await pool.query('SELECT pg_reload_conf()');
  } catch (err) {
    console.warn('[ha] pg_reload_conf failed:', err.message);
  }
}

// For a server with this web address. Call reload() afterwards.
async function allow(url) {
  const ip = await addressOf(hostOf(url));
  write([...copiers().filter(other => other !== ip), ip]);
}

// The place where postgres keeps what a server hasn't copied yet.
const slotOf = (nodeId) => `cg_${nodeId}`.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 63);

// Ends the copying of a server that leaves the cluster, and gives up its slot:
// postgres would keep everything for it until the disk is full. The servers that
// stay (others) are never touched, also when they share an address or a slot name
// with it. Returns false when it still copies.
async function remove(node, others) {
  const slot    = others.some(n => slotOf(n.node_id) === slotOf(node.node_id)) ? null : slotOf(node.node_id);
  const find    = (n) => addressOf(hostOf(n.api_url)).catch(() => null);
  const address = await find(node);
  const staying = await Promise.all(others.map(find));

  // Its connections: by its slot, or by its address for one without a slot.
  const streams = async () => {
    const { rows } = await pool.query(
      `SELECT r.pid, host(r.client_addr) AS address, s.slot_name
         FROM pg_stat_replication r LEFT JOIN pg_replication_slots s ON s.active_pid = r.pid`);
    const its = rows.filter(r => (r.slot_name ? r.slot_name === slot
      : address && r.address === address && !staying.includes(address)));
    return { its, rest: rows.filter(r => !its.includes(r)) };
  };

  const { its, rest } = await streams();
  const kept = [...staying, ...rest.map(r => r.address)];
  const gone = [address, ...its.map(r => r.address)].filter(ip => !kept.includes(ip));
  if (fs.existsSync(FILE)) write(copiers().filter(ip => !gone.includes(ip)));
  await reload();

  // It may connect once more before postgres has read the new list.
  for (let i = 0; i < 20; i++) {
    for (const { pid } of (await streams()).its) await pool.query('SELECT pg_terminate_backend($1)', [pid]);
    await new Promise(done => setTimeout(done, 250));
    await pool.query(
      `SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots
        WHERE slot_name = $1 AND slot_type = 'physical' AND NOT active`, [slot]);
    const { rows } = await pool.query('SELECT 1 FROM pg_replication_slots WHERE slot_name = $1', [slot]);
    if (!rows.length && !(await streams()).its.length) return true;
  }
  return false;
}

// How many bytes the copy of each other server is behind, kept with the server for
// its card and for Zabbix. While a server is off, that is what waits in its slot.
// Empty for a server that has no copy. Runs on the primary.
async function measure() {
  const [{ rows: nodes }, { rows: copies }] = await Promise.all([
    pool.query('SELECT node_id, api_url FROM nodes WHERE node_id IS NOT NULL AND node_id <> $1', [config.node.id]),
    pool.query(
      `SELECT s.slot_name, host(r.client_addr) AS address,
              GREATEST(0, pg_wal_lsn_diff(pg_current_wal_lsn(), COALESCE(r.replay_lsn, s.restart_lsn)))::bigint AS behind
         FROM pg_stat_replication r
         FULL JOIN (SELECT * FROM pg_replication_slots WHERE slot_type = 'physical') s ON s.active_pid = r.pid`),
  ]);
  for (const n of nodes) {
    let copy = copies.find(c => c.slot_name === slotOf(n.node_id));
    if (!copy) {
      const address = await addressOf(hostOf(n.api_url)).catch(() => null);
      copy = address && copies.find(c => !c.slot_name && c.address === address);
    }
    await pool.query('UPDATE nodes SET db_lag_bytes = $2 WHERE node_id = $1', [n.node_id, copy?.behind ?? null]);
  }
  await pool.query('UPDATE nodes SET db_lag_bytes = NULL WHERE node_id = $1 AND db_lag_bytes IS NOT NULL', [config.node.id]);
}

// Runs with every heartbeat. Adds servers of the cluster that are missing. An
// address that none of them uses goes only after ten checks in a row in which
// every server was connected, so a copy that is interrupted always finds its way
// back in, also from another address than its web address.
const CHECKS = 10;
let settled = 0;
async function keepUp() {
  if (!fs.existsSync(FILE)) return;
  const [{ rows: nodes }, { rows: [vip] }, { rows: streams }, { rows: [state] }] = await Promise.all([
    pool.query('SELECT api_url FROM nodes WHERE node_id IS NOT NULL AND node_id <> $1', [config.node.id]),
    pool.query('SELECT host(vip_address) AS address FROM radius_ha_config LIMIT 1'),
    pool.query('SELECT DISTINCT host(client_addr) AS address FROM pg_stat_replication WHERE client_addr IS NOT NULL'),
    pool.query(`SELECT pg_is_in_recovery() AS standby,
                       (SELECT count(*)::int FROM pg_replication_slots WHERE slot_type = 'physical' AND NOT active) AS waiting`),
  ]);
  const found = await Promise.all(nodes.map(n => addressOf(hostOf(n.api_url)).catch(() => null)));
  const own   = await addressOf(hostOf(config.appUrl)).catch(() => null);
  const servers   = [...new Set(found.filter(ip => ip && ip !== own && ip !== vip?.address))];
  const connected = streams.map(s => s.address);

  // Nobody copies from a standby. It has the list for when it becomes the primary.
  const everyone = servers.length === nodes.length
    && (state.standby ? nodes.length > 0 : connected.length >= nodes.length && !state.waiting);
  settled = everyone ? settled + 1 : 0;

  const now  = copiers();
  const kept = settled < CHECKS ? now : now.filter(ip => servers.includes(ip) || connected.includes(ip));
  const next = [...new Set([...kept, ...servers])];
  if (next.length === now.length && next.every(ip => now.includes(ip))) return;
  write(next);
  await reload();
  console.log(`[ha] servers that may copy the database: ${next.join(', ') || 'none'}`);
}

module.exports = { BASE, allow, copiers, hostOf, keepUp, measure, reload, remove, slotOf };
