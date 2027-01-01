// Writes down what happened at a Wi-Fi sign-in: the sign-in log, when a device
// was last seen, and sessions. Kept apart from the answer to the access point,
// because a standby server's database is read-only. It can still let people in;
// its records wait in Redis and are sent to the primary every few seconds.
const { query } = require('../db');
const redis = require('../redis');
const { findPrimary } = require('./primaryNode');

const QUEUE     = 'classguard:radius-records';
const QUEUE_MAX = 50_000;
const BATCH     = 500;

const READ_ONLY = '25006';
// Postgres error classes for a record it can never accept, such as a broken
// address. Trying again would hold up every record behind it.
const badRecord = (err) => /^(22|23)/.test(err.code || '');

async function writeSignIn(r) {
  await query(
    `INSERT INTO radius_auth_log
       (username, mac_address, nas_ip, ssid, result, reject_reason, auth_type, vlan_assigned, logged_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [r.username, r.mac, r.nasIp, r.ssid, r.result, r.reason || null, r.authType, r.vlan || null, r.at]
  );
  if (r.newDevice) {
    // First time this device is seen: it waits for an admin.
    await query(
      `INSERT INTO radius_devices (mac_address, source, status, last_seen, last_auth_at, last_auth_result)
       VALUES ($1, 'radius_seen', 'pending', $2, $2, 'rejected')
       ON CONFLICT (mac_address) DO UPDATE SET
         last_seen = EXCLUDED.last_seen, last_auth_at = EXCLUDED.last_auth_at, last_auth_result = 'rejected'`,
      [r.mac, r.at]
    );
  } else if (r.deviceId) {
    await query(
      'UPDATE radius_devices SET last_seen = $2, last_auth_at = $2, last_auth_result = $3 WHERE id = $1',
      [r.deviceId, r.at, r.result]
    );
  }
}

async function writeSession(r) {
  if (r.status === 'Start') {
    await query(
      `INSERT INTO radius_sessions
         (acct_session_id, username, mac_address, ip_address, nas_ip, nas_id,
          ssid, ap_mac, bytes_in, bytes_out, is_active, started_at, last_update)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,$11,$11)
       ON CONFLICT (acct_session_id) DO UPDATE SET last_update = EXCLUDED.last_update, is_active = true`,
      [r.sessionId, r.username, r.mac, r.framedIp, r.nasIp, r.nasId, r.ssid, r.apMac, r.bytesIn, r.bytesOut, r.at]
    );
  } else if (r.status === 'Interim-Update') {
    await query(
      `UPDATE radius_sessions SET last_update = $5, bytes_in = $2, bytes_out = $3,
         ip_address = COALESCE($4, ip_address)
       WHERE acct_session_id = $1`,
      [r.sessionId, r.bytesIn, r.bytesOut, r.framedIp, r.at]
    );
  } else if (r.status === 'Stop') {
    await query(
      `UPDATE radius_sessions SET is_active = false, last_update = $4, bytes_in = $2, bytes_out = $3
       WHERE acct_session_id = $1`,
      [r.sessionId, r.bytesIn, r.bytesOut, r.at]
    );
  }
  if (r.mac) await query('UPDATE radius_devices SET last_seen = $2 WHERE mac_address = $1', [r.mac, r.at]);
}

// A FreeRADIUS setup from before 0.61.0 is still in use (see radiusSecret.js).
async function writeOldSecret(r) {
  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ('radius_old_secret_at', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value = GREATEST(settings.value, EXCLUDED.value), updated_at = NOW()`, [r.at]);
}

const WRITERS = { signIn: writeSignIn, session: writeSession, oldSecret: writeOldSecret };

async function write(records) {
  for (const r of records) {
    try {
      await WRITERS[r.kind]?.(r);
    } catch (err) {
      if (!badRecord(err)) throw err;
      console.error('[radius] record left out:', err.message);
    }
  }
}

// Never fails and is never waited for: a sign-in must not depend on it.
async function record(kind, details) {
  const entry = { kind, at: new Date().toISOString(), ...details };
  try {
    await write([entry]);
  } catch (err) {
    if (err.code !== READ_ONLY) console.error('[radius] saving a record failed, will try again:', err.message);
    await redis.pipeline().rpush(QUEUE, JSON.stringify(entry)).ltrim(QUEUE, -QUEUE_MAX, -1).exec()
      .catch(e => console.error('[radius] record lost:', e.message));
  }
}

async function send(records) {
  try {
    return await write(records);
  } catch (err) {
    if (err.code !== READ_ONLY) throw err;
  }
  const primary = await findPrimary();
  if (!primary) throw new Error('the primary server is not known yet');
  await primary.request({ method: 'post', path: '/api/v1/radius/internal/records', data: { records }, timeout: 8000 });
}

// Every few seconds on every server. Records stay queued until the primary has
// them, so nothing is lost while it is down.
let sending = false;
async function sendQueued() {
  if (sending) return;
  sending = true;
  try {
    for (;;) {
      const batch = await redis.lrange(QUEUE, 0, BATCH - 1);
      if (!batch.length) return;
      await send(batch.map(s => JSON.parse(s)));
      await redis.ltrim(QUEUE, batch.length, -1);
    }
  } finally {
    sending = false;
  }
}

module.exports = { record, write, sendQueued };
