// Whose screens ClassGuard never locks, covers or restricts: every staff
// account, and any account in a Google OU that a super admin set to "Never"
// under Integrations > Google Workspace > Account Type Rules. Staff must never be
// able to lock each other, or themselves, out by mistake.
const { query } = require('../db');
const { getOuRoleRules } = require('./google');

const NEVER_LOCKED_ERROR = 'ClassGuard never locks or restricts this account, because it belongs to staff or to a Google OU set to "Never".';

// SQL: is user u never locked? `rules` is the placeholder for ouRules(). As
// with account types, the most specific matching OU decides.
const neverLockedSql = (rules) => `(u.role <> 'student' OR COALESCE((
  SELECT r->>'canLock' = 'false' FROM jsonb_array_elements(${rules}::jsonb) r
  WHERE u.google_ou = r->>'ouPrefix' OR starts_with(u.google_ou, rtrim(r->>'ouPrefix', '/') || '/')
  ORDER BY length(r->>'ouPrefix') DESC LIMIT 1), false))`;

const ouRules = async () => JSON.stringify(await getOuRoleRules());

async function includesNeverLocked(userIds) {
  const { rows } = await query(
    `SELECT 1 FROM users u WHERE u.id = ANY($1::uuid[]) AND ${neverLockedSql('$2')} LIMIT 1`, [userIds, await ouRules()]
  );
  return rows.length > 0;
}

// SQL: is the Mac with this serial number assigned to such an account in the
// MDM or inventory? The Mac has no say in it, so a student can't claim it. When
// two systems disagree, the account that can be locked wins.
const neverLockedMacSql = (serial, rules) => `COALESCE((
  SELECT bool_and(${neverLockedSql(rules)})
  FROM integration_devices d JOIN users u ON LOWER(u.email) = LOWER(d.assigned_email)
  WHERE UPPER(d.serial_number) = ${serial} AND u.is_active), false)`;

module.exports = { NEVER_LOCKED_ERROR, ouRules, includesNeverLocked, neverLockedMacSql };
