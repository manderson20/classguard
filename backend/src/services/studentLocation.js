// Whether a student's device is at school, from the address it connects from.
// The same rule as dns-engine/src/policyCache.js: a documented subnet in IP
// Address Management (without subnets of its own) is the school, all else isn't.
// With no subnets documented nobody can tell, so only "anywhere" policies count.
const net = require('net');
const { query } = require('../db');

const TTL = 60_000;
let memo = { at: 0, value: null };

async function schoolSubnets() {
  const { rows } = await query(
    `SELECT s.subnet::text AS subnet FROM ipam_subnets s
     WHERE NOT EXISTS (SELECT 1 FROM ipam_subnets c WHERE c.parent_id = s.id)`);
  return rows.map(r => r.subnet);
}

function load() {
  if (Date.now() - memo.at < TTL) return memo.value;
  const value = schoolSubnets().then((subnets) => {
    const list = new net.BlockList();
    for (const cidr of subnets) {
      const [address, bits] = cidr.split('/');
      const family = net.isIPv6(address) ? 'ipv6' : 'ipv4';
      list.addSubnet(address, Number(bits ?? (family === 'ipv6' ? 128 : 32)), family);
    }
    return { list, empty: !subnets.length };
  });
  memo = { at: Date.now(), value };
  value.catch(() => { memo.at = 0; });
  return value;
}

async function locationOf(ip) {
  const address = String(ip || '').replace(/^::ffff:/, '');
  if (!net.isIP(address)) return 'any';
  const { list, empty } = await load();
  if (empty) return 'any';
  return list.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4') ? 'on_campus' : 'off_campus';
}

module.exports = { schoolSubnets, locationOf };
