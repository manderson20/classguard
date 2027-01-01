// Keeps stored roles in step with services/permissionCatalog.js. Runs after
// the migrations on every install and update, and after a backup restore.
//
// - A permission this server hasn't seen before is given to the built-in
//   Admin role, unless it's marked `sensitive`, and to the built-in Teacher
//   role if it's marked `teacher`. Custom roles never change by themselves.
//   Each permission is only ever handed out once, so unticking one sticks.
// - The first run converts roles from before v0.25, when a user could hold a
//   single role and each area was all-or-nothing.
//
// Takes a database client and doesn't load ../db or ../redis, because the
// migration script has to be able to exit.
const { PERMISSIONS, TEACHER_PERMISSIONS, AREAS, areaOf } = require('./permissionCatalog');

const everyAction = (key) => AREAS.get(key).actions.map(a => `${key}.${a}`);

// Old areas that have since been split up.
const LEGACY_SPLITS = {
  device_view_audit: ['device_view_audit', 'live_view'],
  integrations:      ['integrations', 'infoseciq', 'api_tokens'],
  network:           ['network', 'network_tools'],
};

// What every admin could already do whatever their role said, because nothing
// checked. Converted roles keep it, so nobody loses access they were using;
// it can now be unticked.
const LEGACY_EVERY_ADMIN = [
  'my_classes', 'class_control', 'class_chat', 'my_filters', 'penalty_box', 'penalty_box_place', 'penalty_box_release', 'penalty_box_requests', 'lockdown_tests',
  'lessons', 'phone_directory', 'any_class', 'dashboard', 'screen_time', 'filter_groups',
  'device_fleet', 'dry_run',
].flatMap(everyAction).concat('classes.view');

// Permissions that were split up after v0.25. A role that held the old one gets
// the new ones, except that the built-in Teacher role only gets those marked
// `teacher`. Done here and not in a migration, so that it also covers a backup
// from an older version.
const SPLIT_PERMISSIONS = {
  'penalty_box.edit': ['penalty_box_release.edit', 'penalty_box_place.edit'], // 0.73.0: teachers ask, administrators place and release
};

async function splitPermissions(client, seen) {
  for (const [old, parts] of Object.entries(SPLIT_PERMISSIONS)) {
    if (!seen.delete(old)) continue;
    const { rows } = await client.query(
      'SELECT r.id, r.base_role FROM custom_roles r JOIN custom_role_permissions p ON p.role_id = r.id WHERE p.permission_key = $1', [old]);
    for (const role of rows) {
      await grant(client, role.id, role.base_role === 'teacher' ? parts.filter(p => areaOf(p).teacher) : parts);
    }
    await client.query('DELETE FROM custom_role_permissions WHERE permission_key = $1', [old]);
    await client.query('DELETE FROM permission_keys_seen WHERE permission_key = $1', [old]);
    await client.query('INSERT INTO permission_keys_seen (permission_key) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING', [parts]);
    parts.forEach(p => seen.add(p));
  }
}

function convertLegacyKeys(keys) {
  const areas = keys.flatMap(k => LEGACY_SPLITS[k] || [k]).filter(k => AREAS.has(k));
  return [...new Set([...areas.flatMap(everyAction), ...LEGACY_EVERY_ADMIN])];
}

async function setPermissions(client, roleId, permissions) {
  await client.query('DELETE FROM custom_role_permissions WHERE role_id = $1', [roleId]);
  await grant(client, roleId, permissions);
}

async function grant(client, roleId, permissions) {
  await client.query(
    `INSERT INTO custom_role_permissions (role_id, permission_key)
     SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`,
    [roleId, permissions]
  );
}

async function convertLegacyRoles(client) {
  const { rows: [{ fresh }] } = await client.query('SELECT NOT EXISTS (SELECT 1 FROM users) AS fresh');
  const { rows: roles } = await client.query(
    `SELECT r.id, r.base_role, COALESCE(array_agg(p.permission_key) FILTER (WHERE p.permission_key IS NOT NULL), '{}') AS keys
     FROM custom_roles r LEFT JOIN custom_role_permissions p ON p.role_id = r.id
     GROUP BY r.id`
  );
  for (const role of roles) {
    if (role.base_role === 'superadmin') {
      await setPermissions(client, role.id, []); // always has everything, nothing to store
    } else if (role.base_role === 'teacher') {
      // Ticking boxes on Teacher never did anything before, so leftover ticks
      // must not suddenly start working.
      await setPermissions(client, role.id, TEACHER_PERMISSIONS);
    } else if (role.base_role === 'admin' && fresh) {
      await setPermissions(client, role.id, PERMISSIONS);
    } else {
      await setPermissions(client, role.id, convertLegacyKeys(role.keys));
    }
  }

  // An admin with a custom role had only what that role allowed. Moving them
  // to 'staff' keeps it that way: as 'admin' the Admin role would be added on
  // top. role_source 'manual' stops directory sync from switching them back.
  await client.query(
    `INSERT INTO user_roles (user_id, role_id)
     SELECT u.id, r.id FROM users u JOIN custom_roles r ON r.id = u.custom_role_id
     WHERE u.role = 'admin' AND NOT r.is_builtin
     ON CONFLICT DO NOTHING`
  );
  await client.query(
    `UPDATE users u SET role = 'staff', role_source = 'manual', updated_at = NOW()
     FROM custom_roles r
     WHERE r.id = u.custom_role_id AND u.role = 'admin' AND NOT r.is_builtin`
  );
}

async function syncRoles(client) {
  const { rows } = await client.query('SELECT permission_key FROM permission_keys_seen');
  const seen = new Set(rows.map(r => r.permission_key));
  await splitPermissions(client, seen);

  const added = PERMISSIONS.filter(p => !seen.has(p));
  if (!added.length) return { converted: false, added: [] };

  const converted = seen.size === 0;
  if (converted) {
    await convertLegacyRoles(client);
  } else {
    const { rows: builtin } = await client.query(
      `SELECT id, base_role FROM custom_roles WHERE base_role IN ('admin', 'teacher')`
    );
    for (const role of builtin) {
      const wanted = role.base_role === 'teacher'
        ? added.filter(p => areaOf(p).teacher)
        : added.filter(p => !areaOf(p).sensitive);
      await grant(client, role.id, wanted);
    }
  }
  await client.query(
    'INSERT INTO permission_keys_seen (permission_key) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING',
    [added]
  );
  return { converted, added };
}

module.exports = { syncRoles, convertLegacyKeys };
