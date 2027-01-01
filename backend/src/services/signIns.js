// Sign-ins: the tokens people get, and ending them before they run out.
//
// A token can't be taken back, so the account holds a time (users.signed_out_at)
// and every token from before it is refused (middleware/auth.js). Students are
// left out: their tokens open nothing, and only Google signs them in.
const jwt    = require('jsonwebtoken');
const config = require('../config');
const events = require('../events');
const { query } = require('../db');
const { invalidateAccess } = require('./permissions');

// `at` is when it was made, in milliseconds. iat only has whole seconds, which
// would refuse someone who signs in again within the same second.
const tokenFor = (user) => jwt.sign(
  { userId: user.id, email: user.email, role: user.role, at: Date.now() }, config.jwt.secret, { expiresIn: config.jwt.expiresIn });

// `since` comes from getAccess().
const isOver = (claims, since) => !!since && (claims.at ?? claims.iat * 1000) <= since;

// Ends every sign-in of this person, on all devices. Other servers of the
// cluster follow within a minute, when they look the account up again.
async function endAll(userId) {
  await query('UPDATE users SET signed_out_at = $2 WHERE id = $1', [userId, new Date()]);
  await invalidateAccess(userId);
  events.emit('account:signed_out', { userId });
}

// --- Password sign-in for the emergency account only ---

const ONLY_KEY = 'password_sign_in_only';

// The account that may still use a password, or null when everyone with one may.
// An account that was turned off, lost its password or is no super admin doesn't
// count: then the limit is off, so that nobody is locked out.
async function emergencyAccount() {
  const { rows: [account] } = await query(
    `SELECT u.id, u.full_name, u.email FROM settings s JOIN users u ON u.id::text = s.value
      WHERE s.key = $1 AND u.role = 'superadmin' AND u.is_active AND u.password_hash IS NOT NULL`, [ONLY_KEY]);
  return account || null;
}

async function setEmergencyAccount(userId, actor) {
  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [ONLY_KEY, userId || '']);
  await query(`INSERT INTO audit_log (actor_id, action, target_type, target_id, details) VALUES ($1, 'password_sign_in', 'user', $2, $3)`,
    [actor, userId, JSON.stringify({ only_emergency_account: !!userId })]);
}

module.exports = { ONLY_KEY, tokenFor, isOver, endAll, emergencyAccount, setEmergencyAccount };
