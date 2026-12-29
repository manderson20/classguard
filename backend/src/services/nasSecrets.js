// Changes the RADIUS shared secret of many NAS clients at once.
//
// A secret only works when both sides have it. UniFi equipment takes its
// secret from a RADIUS profile on the controller, so for UniFi this changes
// ClassGuard and the controller together: if the controller refuses,
// ClassGuard keeps the old secret too. Other vendors have to be changed on the
// equipment by hand.
const net = require('net');
const { pool } = require('../db');
const unifi = require('./network/unifi');

// The secret is written unquoted into FreeRADIUS's clients.conf, so only
// characters that mean nothing there. UniFi allows 48 at most.
const SECRET_RE = /^[A-Za-z0-9._-]{16,48}$/;
const SECRET_RULE = 'Use 16 to 48 characters: letters, numbers, dots, dashes and underscores.';

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

// Every address equipment may use to reach ClassGuard's RADIUS: the shared
// address, and each node's own one (recommended as the fallback server).
async function serverAddresses() {
  const [{ rows: ha }, { rows: nodes }] = await Promise.all([
    pool.query('SELECT host(vip_address) AS ip FROM radius_ha_config'),
    pool.query('SELECT api_url FROM nodes WHERE is_active = true'),
  ]);
  const hosts = nodes.map(n => { try { return new URL(n.api_url).hostname; } catch { return null; } });
  return new Set([...ha.map(h => h.ip), ...hosts].filter(ip => ip && net.isIP(ip)));
}

async function unifiControllers() {
  const { rows } = await pool.query(
    `SELECT * FROM network_controllers WHERE vendor = 'unifi' AND is_active = true ORDER BY created_at`
  );
  return rows;
}

// Equipment a UniFi controller manages gets its secret from there, even if its
// NAS client was added by hand and labelled as something else.
const VENDOR_SQL = (n) => `CASE WHEN host(ip_address) = ANY($${n}::text[]) THEN 'unifi' ELSE vendor END`;

const serversOf = (profile) => [...(profile.auth_servers || []), ...(profile.acct_servers || [])];

// By address only, never by profile name: someone may have added another
// RADIUS server to the profile called "ClassGuard".
const isOurs = (server, addresses) => addresses.has(server.ip);

const usesClassGuard = (profile, addresses) => serversOf(profile).some(s => isOurs(s, addresses));

/** What a change would touch, for the admin to check first. Never includes a secret. */
async function getPlan() {
  const [addresses, controllers] = await Promise.all([serverAddresses(), unifiControllers()]);
  const managed = [];
  const details = await Promise.all(controllers.map(async (c) => {
    try {
      const profiles = await unifi.fetchRadiusProfiles(c);
      managed.push(...(await unifi.fetchDevices(c)).map(d => d.ip));
      return {
        name: c.name,
        profiles: profiles.filter(p => usesClassGuard(p, addresses)).map(p => p.name),
        other_profiles: profiles.filter(p => !usesClassGuard(p, addresses)).map(p => p.name),
      };
    } catch (err) {
      return { name: c.name, error: err.message, profiles: [], other_profiles: [] };
    }
  }));
  const { rows: vendors } = await pool.query(
    `SELECT ${VENDOR_SQL(1)} AS vendor, count(*)::int AS count FROM radius_nas GROUP BY 1 ORDER BY 2 DESC, 1`,
    [managed]
  );
  return { vendors, secret_rule: SECRET_RULE, controllers: details };
}

// UniFi replaces the whole server list, so entries for other RADIUS servers
// are sent back exactly as they were read.
function withSecret(profile, addresses, secret) {
  const patch = {};
  for (const key of ['auth_servers', 'acct_servers']) {
    if (!profile[key]?.length) continue;
    patch[key] = profile[key].map(s => (isOurs(s, addresses) ? { ...s, x_secret: secret } : s));
  }
  return patch;
}

const currentServers = (profile) => Object.fromEntries(
  ['auth_servers', 'acct_servers'].filter(k => profile[k]?.length).map(k => [k, profile[k]])
);

/** Everything to change on the controllers. Reads only, so failing here is harmless. */
async function findProfiles(addresses) {
  const targets = [];
  for (const controller of await unifiControllers()) {
    let profiles;
    try {
      profiles = await unifi.fetchRadiusProfiles(controller);
    } catch (err) {
      throw fail(502, `Nothing was changed. UniFi controller ${controller.name}: ${err.message}`);
    }
    for (const profile of profiles.filter(p => usesClassGuard(p, addresses))) {
      // Without the current secrets we couldn't keep the other servers' or undo a failure.
      if (serversOf(profile).some(s => !s.x_secret)) {
        throw fail(502, `Nothing was changed. The account for UniFi controller ${controller.name} can't read the secrets in its "${profile.name}" RADIUS profile. Give it Full Management of the Network app.`);
      }
      targets.push({ controller, profile });
    }
  }
  if (!targets.length) {
    throw fail(409, 'Nothing was changed. No RADIUS profile on the UniFi controller points at ClassGuard.');
  }
  return targets;
}

/** Addresses of the equipment the UniFi controllers manage. */
async function managedAddresses({ required }) {
  const ips = [];
  for (const controller of await unifiControllers()) {
    try {
      ips.push(...(await unifi.fetchDevices(controller)).map(d => d.ip));
    } catch (err) {
      if (required) throw fail(502, `Nothing was changed. UniFi controller ${controller.name}: ${err.message}`);
    }
  }
  return ips;
}

/**
 * Give every NAS client of these vendors the same new secret.
 * updateUnifi also changes it on the UniFi controllers; if that fails, nothing
 * is changed on either side.
 */
async function changeSecrets({ vendors, secret, updateUnifi }) {
  if (typeof secret !== 'string' || !SECRET_RE.test(secret)) throw fail(400, SECRET_RULE);
  if (!Array.isArray(vendors) || !vendors.length || !vendors.every(v => typeof v === 'string')) {
    throw fail(400, 'Choose which NAS clients to change.');
  }
  const hasUnifi  = vendors.includes('unifi');
  const pushUnifi = hasUnifi && updateUnifi === true;
  const addresses = pushUnifi ? await serverAddresses() : null;
  const managed   = await managedAddresses({ required: pushUnifi });

  const client = await pool.connect();
  const tried = [];
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE radius_nas SET shared_secret = $1, vendor = ${VENDOR_SQL(3)}, updated_at = NOW()
       WHERE ${VENDOR_SQL(3)} = ANY($2) RETURNING name, host(ip_address) AS ip, vendor`,
      [secret, vendors, managed]
    );
    if (!rows.length) throw fail(400, 'There are no NAS clients of that kind.');
    if (hasUnifi) {
      // Used for access points and switches found later, and by UniFi Setup.
      await client.query(
        `INSERT INTO settings (key, value, updated_at) VALUES ('radius_default_nas_secret', $1, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [secret]
      );
    }
    if (pushUnifi) {
      for (const target of await findProfiles(addresses)) {
        // Listed before the call: one that timed out may still have been applied.
        tried.push(target);
        try {
          await unifi.updateRadiusProfile(target.controller, target.profile._id, withSecret(target.profile, addresses, secret));
        } catch (err) {
          const answer = (err.response || err.cause?.response)?.status;
          if (answer >= 400 && answer < 500) tried.pop(); // refused, so not applied
          throw fail(502, `UniFi controller ${target.controller.name}: ${err.message}`);
        }
      }
    }
    await client.query('COMMIT');
    return {
      updated: rows.length,
      manual:  rows.filter(r => r.vendor !== 'unifi' || !pushUnifi).sort((a, b) => a.name.localeCompare(b.name)),
      profiles: tried.map(t => ({ controller: t.controller.name, profile: t.profile.name })),
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    const stuck = [];
    for (const { controller, profile } of tried) {
      await unifi.updateRadiusProfile(controller, profile._id, currentServers(profile))
        .catch(() => stuck.push(`"${profile.name}" on ${controller.name}`));
    }
    if (!tried.length && err.message.startsWith('Nothing was changed')) throw err;
    throw fail(err.status || 500, stuck.length
      ? `The change failed (${err.message}). ClassGuard kept the old secret, but these UniFi RADIUS profiles may have the new one: ${stuck.join(', ')}. Run the change again once the controller answers.`
      : `Nothing was changed. ${err.message}`);
  } finally {
    client.release();
  }
}

module.exports = { getPlan, changeSecrets };
