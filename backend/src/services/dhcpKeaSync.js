// Rebuilds Kea's entire subnet4 list (reservations embedded per-subnet) from
// Postgres and pushes it via config-set — see kea.js for why
// this replaces incremental subnet4-add/reservation-add (those need
// commercial-only hooks we don't have).
//
// Run on every subnet/reservation CRUD AND every 5 seconds on every server:
// Kea forgets its subnets when it restarts, and a standby learns about changes
// from its copy of the database.
const crypto = require('crypto');
const { pool } = require('../db');
const config = require('../config');
const dhcpPair = require('./dhcpPair');
const kea = require('./kea');
const replaced = require('./replaced');
const serverAddresses = require('./serverAddresses');

// db: a client inside a transaction, to see what it would change
async function buildSubnets(db = pool) {
  const { rows: subnets } = await db.query('SELECT * FROM dhcp_subnets WHERE is_active = true ORDER BY kea_subnet_id');
  const { rows: globalOpts } = await db.query(
    `SELECT * FROM dhcp_options WHERE scope='global' AND is_active=true ORDER BY id`
  );
  const { rows: allReservations } = await db.query('SELECT * FROM dhcp_reservations ORDER BY id');

  const server = { address: serverAddresses.ownAddress(), dnsServers: await serverAddresses.dnsServers() };

  const subnet4 = [];
  for (const subnet of subnets) {
    const { rows: subnetOpts } = await db.query(
      `SELECT * FROM dhcp_options WHERE scope='subnet' AND dhcp_subnet_id=$1 AND is_active=true ORDER BY id`,
      [subnet.id]
    );
    const subnetNames = new Set(subnetOpts.map(o => o.option_name));
    const merged = [...subnetOpts, ...globalOpts.filter(o => !subnetNames.has(o.option_name))];
    const reservations = allReservations.filter(r => r.subnet_id === subnet.id);
    subnet4.push(kea.dbRowToKeaSubnet(subnet, merged, reservations, server));
  }

  return subnet4;
}

// What this server's Kea has to run, and a mark to recognize it by.
async function wanted() {
  const { serve, hook } = await dhcpPair.role();
  const subnet4 = serve ? await buildSubnets() : [];
  const extraHooks = subnet4.length && hook ? [hook] : [];
  const { rows: [copy] } = await pool.query(`SELECT value FROM settings WHERE key = 'dhcp_copy_leases_at'`);
  const mark = crypto.createHash('sha256').update(JSON.stringify(
    // Only the standby copies all leases again, see copyLeasesAgain().
    [subnet4, extraHooks, config.node.role === 'primary' ? null : copy?.value]
  )).digest('hex');
  return { subnet4, extraHooks, mark };
}

// Sends Kea its subnets when they differ from what it runs, or always with
// `force`. Not more often than needed: two servers that work together check with
// each other after every change, and give out no addresses for about 5 seconds.
async function sync({ force = false } = {}) {
  const { subnet4, extraHooks, mark } = await wanted();
  const had = kea.readMark(await kea.getRunningConfig());
  const changed = force || had !== mark;
  if (changed) {
    try {
      await kea.applySubnets(subnet4, { extraHooks, mark });
    } catch (err) {
      // Wrong subnets change nothing. But when the two servers can't be paired,
      // Kea is left without anything: then the primary carries on alone.
      if (extraHooks.length && !err.unreachable) {
        await kea.applySubnets(config.node.role === 'primary' ? subnet4 : []).catch(() => {});
      }
      throw err;
    }
  }
  // Said here too, so that an admin who changes something on this server knows.
  if (replaced.getState() === 'replaced') throw new Error(replaced.whyNot());
  return {
    subnets: subnet4.length, reservations: subnet4.reduce((n, s) => n + (s.reservations?.length || 0), 0),
    changed, restarted: changed && had === null && subnet4.length > 0,
  };
}

// One at a time, or an older configuration could arrive last.
let last = Promise.resolve();
function run(options) {
  const next = last.then(() => sync(options));
  last = next.catch(() => {});
  return next;
}

// Leases that were written down by hand, such as by Windows Import, are only on
// this server. The standby fetches them all within about 15 seconds.
async function copyLeasesAgain() {
  await pool.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ('dhcp_copy_leases_at', NOW()::text, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`
  );
}

module.exports = { run, buildSubnets, copyLeasesAgain };
