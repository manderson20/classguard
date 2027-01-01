// Rebuilds Kea's entire subnet4 list (reservations embedded per-subnet) from
// Postgres and pushes it via config-set/config-write — see kea.js for why
// this replaces incremental subnet4-add/reservation-add (those need
// commercial-only hooks we don't have).
//
// Run on every subnet/reservation CRUD AND on a schedule: config-set is
// runtime-only and config-write only persists inside the container's own
// filesystem, so any Kea container restart/recreate reverts to the static
// on-disk template (empty subnet4) until this runs again. The periodic
// schedule makes that self-healing instead of depending on an admin
// remembering to click "Sync to Kea".
const { pool } = require('../db');
const kea = require('./kea');
const replaced = require('./replaced');
const serverAddresses = require('./serverAddresses');

async function clearSubnets() {
  const running = await kea.getRunningConfig();
  if (running.Dhcp4.subnet4?.length) await kea.applySubnets([]);
}

// db: a client inside a transaction, to see what it would change
async function buildSubnets(db = pool) {
  const { rows: subnets } = await db.query('SELECT * FROM dhcp_subnets WHERE is_active = true');
  const { rows: globalOpts } = await db.query(
    `SELECT * FROM dhcp_options WHERE scope='global' AND is_active=true`
  );
  const { rows: allReservations } = await db.query('SELECT * FROM dhcp_reservations');

  const server = { address: serverAddresses.ownAddress(), dnsServers: await serverAddresses.dnsServers() };

  const subnet4 = [];
  for (const subnet of subnets) {
    const { rows: subnetOpts } = await db.query(
      `SELECT * FROM dhcp_options WHERE scope='subnet' AND dhcp_subnet_id=$1 AND is_active=true`,
      [subnet.id]
    );
    const subnetNames = new Set(subnetOpts.map(o => o.option_name));
    const merged = [...subnetOpts, ...globalOpts.filter(o => !subnetNames.has(o.option_name))];
    const reservations = allReservations.filter(r => r.subnet_id === subnet.id);
    subnet4.push(kea.dbRowToKeaSubnet(subnet, merged, reservations, server));
  }

  return subnet4;
}

async function run() {
  if (!await replaced.mayServeDhcp(clearSubnets)) throw new Error(replaced.whyNot());

  const subnet4 = await buildSubnets();
  await kea.applySubnets(subnet4);
  return { subnets: subnet4.length, reservations: subnet4.reduce((n, s) => n + (s.reservations?.length || 0), 0) };
}

// Kea forgets its subnets when it restarts, and gives out no addresses until
// they are sent again. → true when they were missing and had to be sent.
async function restoreIfEmpty() {
  if (!await replaced.mayServeDhcp(clearSubnets)) return false;
  const { rows: [{ active }] } = await pool.query('SELECT COUNT(*)::int AS active FROM dhcp_subnets WHERE is_active = true');
  if (!active) return false;
  const running = await kea.getRunningConfig();
  if (running.Dhcp4.subnet4?.length && kea.isListening(running.Dhcp4)) return false;
  await run();
  return true;
}

module.exports = { run, buildSubnets, restoreIfEmpty };
