// The secret that FreeRADIUS shows when it asks ClassGuard about a sign-in. It
// is good for nothing else. The servers share it: the primary makes it up once
// and keeps it encrypted in the database.
//
// Setups from before 0.61.0 show the server's INTERNAL_SECRET instead. That
// stays accepted until an admin turns it off, once FreeRADIUS has been set up again.
const crypto = require('crypto');
const { query } = require('../db');
const config = require('../config');
const { same } = require('./clusterLink');
const { record } = require('./radiusRecords');
const { seal, open } = require('./secretBox');

const SEALED  = 'radius_secret_sealed'; // not one of the settings the API returns
const OLD_OFF = 'radius_old_secret_off';
const OLD_AT  = 'radius_old_secret_at';
const NOTE_EVERY_MS = 10 * 60_000;

async function stored() {
  const { rows } = await query('SELECT key, value FROM settings WHERE key IN ($1, $2, $3)', [SEALED, OLD_OFF, OLD_AT]);
  const value = (key) => rows.find(r => r.key === key)?.value || null;
  return { sealed: value(SEALED), secret: open(value(SEALED)), oldOff: value(OLD_OFF) === 'true', oldAt: value(OLD_AT) };
}

// For FreeRADIUS's configuration. null on a standby that has no readable copy yet.
async function current() {
  const { sealed, secret } = await stored();
  if (secret || config.node.role !== 'primary') return secret;
  // Only replaces what was there before, so two requests at once agree.
  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
     WHERE settings.value IS NOT DISTINCT FROM $3`,
    [SEALED, seal(crypto.randomBytes(32).toString('hex')), sealed]);
  return (await stored()).secret;
}

async function oldSecret() {
  const { oldOff, oldAt } = await stored();
  return { accepted: !oldOff, last_used: oldAt };
}

async function stopAcceptingOld() {
  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, 'true', NOW())
     ON CONFLICT (key) DO UPDATE SET value = 'true', updated_at = NOW()`, [OLD_OFF]);
}

let notedAt = 0;
async function check(given) {
  if (!given) return false;
  const { secret, oldOff } = await stored();
  if (same(given, secret)) return true;
  if (oldOff || !same(given, process.env.INTERNAL_SECRET)) return false;
  if (Date.now() - notedAt > NOTE_EVERY_MS) {
    notedAt = Date.now();
    record('oldSecret', {});
  }
  return true;
}

// Express middleware for the sign-in endpoints.
async function requireRadiusSecret(req, res, next) {
  try {
    if (await check(req.headers['x-internal-secret'])) return next();
  } catch (err) {
    console.error('[radius] checking the secret failed:', err.message);
    return res.status(503).json({ error: 'unavailable' });
  }
  res.status(401).json({ error: 'unauthorized' });
}

module.exports = { current, check, oldSecret, stopAcceptingOld, requireRadiusSecret };
