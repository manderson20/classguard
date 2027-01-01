// The IPv4 addresses that devices on the school's networks can reach ClassGuard
// at. The containers only see Docker's own addresses, so these come from the
// server's settings (.env) and from the list of nodes.
const net = require('net');
const { pool } = require('../db');
const config = require('../config');

const usable = (ip) => net.isIPv4(ip || '') && ip !== '0.0.0.0' && !ip.startsWith('127.');

// This server's own address, or null when it isn't known.
function ownAddress() {
  return [process.env.DNS_BIND_IP, process.env.CLASSGUARD_HOST].find(usable) || null;
}

// Every server answers DNS on its own address, and none on the shared one.
// This server comes first.
async function dnsServers() {
  const { rows } = await pool.query(
    'SELECT api_url FROM nodes WHERE node_id <> $1 AND is_active AND api_url IS NOT NULL ORDER BY node_id',
    [config.node.id]
  );
  const others = rows.map(r => { try { return new URL(r.api_url).hostname; } catch { return null; } });
  return [...new Set([ownAddress(), ...others].filter(usable))];
}

module.exports = { ownAddress, dnsServers };
