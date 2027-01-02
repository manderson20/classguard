// Works out what a signed-in person can do.
//
// Everyone has one base account type (users.role) plus any number of extra
// roles (user_roles). Permissions are the sum of all of them: a role only ever
// adds access, so no role overrides or limits another.
//   student     no permissions at all, extra roles are ignored
//   staff       nothing from the account type; only what the extra roles give
//   teacher     the built-in, editable Teacher role, plus extra roles
//   admin       the built-in, editable Admin role, plus extra roles
//   superadmin  everything, always
const { query } = require('../db');
const redis = require('../redis');
const events = require('../events');
const { PERMISSIONS, PERMISSION_CATALOG, AREAS, isClassroom, inPlaces } = require('./permissionCatalog');

const ACCESS_TTL = 60; // seconds; role changes made in the UI clear it at once
const ACCOUNT_TYPES = ['student', 'staff', 'teacher', 'admin', 'superadmin'];
const accessKey = (userId) => `user:access:${userId}`;

// { role, active, since, permissions: [], limits: {}, classPlaces: {} }, where sign-ins
// from before `since` are over, or null if the user doesn't exist.
//
// A role can be limited to some schools or OUs (services/places.js). What it gives
// is in `limits` ({ permission: { schools, ous } }) and not in `permissions`, which
// only holds what has no limit. Classroom permissions are in both: they always reach
// the person's own classes, and the places come on top of those. `only` says
// that no other role gives it without a limit. `classPlaces` has the places of the
// Classroom permissions that only limited roles give (services/classReach.js).
async function getAccess(userId) {
  const cached = await redis.get(accessKey(userId)).catch(() => null);
  if (cached) {
    try {
      const access = JSON.parse(cached);
      if (access.classPlaces) return access; // not one from before an update
    } catch { /* fall through to the database */ }
  }

  const { rows: [user] } = await query('SELECT role, is_active, signed_out_at FROM users WHERE id = $1', [userId]);
  if (!user) return null;

  let permissions = [];
  const classPlaces = {};
  const limits = {};
  if (user.role === 'superadmin') {
    permissions = PERMISSIONS;
  } else if (user.role !== 'student') {
    const { rows } = await query(
      `SELECT p.permission_key, l.role_id IS NOT NULL AS limited,
              ARRAY(SELECT school_id FROM role_places WHERE user_id = $1 AND role_id = r.id AND school_id IS NOT NULL) AS schools,
              ARRAY(SELECT ou FROM role_places WHERE user_id = $1 AND role_id = r.id AND ou IS NOT NULL) AS ous
       FROM custom_role_permissions p
       JOIN custom_roles r ON r.id = p.role_id
       LEFT JOIN role_limits l ON l.role_id = r.id AND l.user_id = $1
       WHERE r.base_role = $2
          OR r.id IN (SELECT role_id FROM user_roles WHERE user_id = $1)`,
      [userId, user.role]
    );
    const all = new Set(), unlimited = new Set();
    for (const { permission_key: key, limited, schools, ous } of rows) {
      if (!limited || isClassroom(key)) all.add(key);
      if (!limited) unlimited.add(key);
      if (!limited) continue;
      for (const found of [inPlaces(key) && limits, isClassroom(key) && classPlaces].filter(Boolean)) {
        const at = found[key] || { schools: [], ous: [] };
        found[key] = { schools: [...new Set([...at.schools, ...schools])], ous: [...new Set([...at.ous, ...ous])] };
      }
    }
    for (const key of Object.keys(limits)) if (!unlimited.has(key)) limits[key].only = true;
    permissions = [...all];
    for (const key of Object.keys(classPlaces)) if (unlimited.has(key)) delete classPlaces[key];
  }

  // ownClasses is for a server of the cluster that still runs 0.80.
  const access = { role: user.role, active: user.is_active !== false, since: user.signed_out_at?.getTime() || null, permissions, limits, classPlaces, ownClasses: Object.keys(classPlaces) };
  await redis.set(accessKey(userId), JSON.stringify(access), 'EX', ACCESS_TTL).catch(() => {});
  return access;
}

// user is req.user or socket.user, filled in by middleware/auth.js.
function can(user, permission) {
  if (!user) return false;
  if (user.role === 'superadmin') return true;
  return !!user.permissions?.has(permission);
}

// Areas the person can open but not change, so the UI can say so.
function readOnlyAreas(user) {
  return PERMISSION_CATALOG
    .filter(p => p.actions.includes('view') && p.actions.includes('edit'))
    .filter(p => can(user, `${p.key}.view`) && !can(user, `${p.key}.edit`))
    .map(p => p.key);
}

// "You don't have permission to edit DHCP."
function deniedMessage(permission) {
  const [key, action] = permission.split('.');
  return `You don't have permission to ${action} ${AREAS.get(key)?.label || key}. A super admin can add it to one of your roles.`;
}

async function clearKeys(ids) {
  if (!ids.length) return;
  const pipeline = redis.pipeline();
  for (const id of ids) pipeline.del(accessKey(id));
  await pipeline.exec();
  events.emit('access:changed', { userIds: ids }); // open pages get other live notices
}

const invalidateAccess = (userId) => clearKeys([userId]);

// Call when a role's own permissions change.
async function invalidateAccessForRole(roleId) {
  const { rows } = await query(
    `SELECT user_id AS id FROM user_roles WHERE role_id = $1
     UNION
     SELECT u.id FROM users u JOIN custom_roles r ON r.base_role = u.role WHERE r.id = $1`,
    [roleId]
  );
  await clearKeys(rows.map(r => r.id));
}

module.exports = {
  ACCOUNT_TYPES, getAccess, can, readOnlyAreas, deniedMessage,
  invalidateAccess, invalidateAccessForRole,
};
