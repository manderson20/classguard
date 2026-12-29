const { Router } = require('express');
const { query, withTransaction } = require('../db');
const { authenticate } = require('../middleware/auth');
const { requireSuperadmin } = require('../middleware/roles');
const { invalidateAccess, invalidateAccessForRole } = require('../services/permissions');
const { PERMISSION_CATALOG, PERMISSIONS, PERMISSION_SET, withView } = require('../services/permissionCatalog');

const router = Router();

// Deciding what a role grants is the same as granting it to yourself, so this
// is superadmin-only and can't be given to a role.
router.use(authenticate, requireSuperadmin);

// Returns the cleaned list, or null after answering with a 400.
function readPermissions(req, res) {
  const { permissions } = req.body;
  if (!Array.isArray(permissions)) {
    res.status(400).json({ error: 'permissions array required' });
    return null;
  }
  const unknown = permissions.filter(p => !PERMISSION_SET.has(p));
  if (unknown.length) {
    res.status(400).json({ error: `Unknown permission(s): ${unknown.join(', ')}` });
    return null;
  }
  return withView(permissions);
}

async function savePermissions(client, roleId, permissions) {
  await client.query('DELETE FROM custom_role_permissions WHERE role_id = $1', [roleId]);
  await client.query(
    'INSERT INTO custom_role_permissions (role_id, permission_key) SELECT $1, unnest($2::text[])',
    [roleId, permissions]
  );
}

const audit = (client, req, action, roleId, details) => client.query(
  `INSERT INTO audit_log (actor_id, action, target_type, target_id, details) VALUES ($1, $2, 'role', $3, $4)`,
  [req.user.userId, action, roleId, JSON.stringify(details)]
);

const duplicateName = (err, res) => {
  if (err.code !== '23505') throw err;
  res.status(409).json({ error: 'A role with this name already exists' });
};

// GET /api/v1/custom-roles/catalog — every area and the actions it has
router.get('/catalog', (req, res) => {
  res.json(PERMISSION_CATALOG);
});

// Built-in roles count everyone with that account type.
const ROLE_SQL = `
  SELECT r.id, r.name, r.description, r.is_builtin, r.is_locked, r.base_role, r.created_at, r.updated_at,
         (SELECT COUNT(*)::int FROM users u WHERE u.role = r.base_role)
         + (SELECT COUNT(*)::int FROM user_roles ur WHERE ur.role_id = r.id) AS user_count
  FROM custom_roles r`;

// GET /api/v1/custom-roles
router.get('/', async (req, res) => {
  const { rows } = await query(`${ROLE_SQL} ORDER BY r.name`);
  res.json(rows);
});

// GET /api/v1/custom-roles/:id
router.get('/:id', async (req, res) => {
  const { rows: [role] } = await query(`${ROLE_SQL} WHERE r.id = $1`, [req.params.id]);
  if (!role) return res.status(404).json({ error: 'Role not found' });

  const { rows: permRows } = await query(
    'SELECT permission_key FROM custom_role_permissions WHERE role_id = $1', [role.id]
  );
  // Capped: a built-in role can cover thousands of accounts.
  const { rows: users } = await query(
    `SELECT id, full_name, email FROM users
     WHERE role = $2 OR id IN (SELECT user_id FROM user_roles WHERE role_id = $1)
     ORDER BY full_name LIMIT 20`,
    [role.id, role.base_role]
  );
  const permissions = role.is_locked
    ? PERMISSIONS
    : permRows.map(r => r.permission_key).filter(p => PERMISSION_SET.has(p));
  res.json({ ...role, permissions, users });
});

// POST /api/v1/custom-roles  body: { name, description?, copy_from? }
// copy_from is a role id to start with the same permissions as.
router.post('/', async (req, res) => {
  const { description = null, copy_from = null } = req.body;
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'name is required' });

  try {
    const role = await withTransaction(async (client) => {
      const { rows: [created] } = await client.query(
        'INSERT INTO custom_roles (name, description) VALUES ($1,$2) RETURNING *', [name, description]
      );
      if (copy_from) {
        await client.query(
          `INSERT INTO custom_role_permissions (role_id, permission_key)
           SELECT $1, permission_key FROM custom_role_permissions WHERE role_id = $2`,
          [created.id, copy_from]
        );
      }
      await audit(client, req, 'role_created', created.id, { name, copy_from });
      return created;
    });
    res.status(201).json(role);
  } catch (err) {
    duplicateName(err, res);
  }
});

// PATCH /api/v1/custom-roles/:id — built-in roles keep their name and
// description so they stay recognizable; only their permissions can change.
router.patch('/:id', async (req, res) => {
  const { name, description } = req.body;
  if (name === undefined && description === undefined) {
    return res.status(400).json({ error: 'name or description required' });
  }
  if (name !== undefined && !String(name).trim()) return res.status(400).json({ error: 'name is required' });
  const { rows: existing } = await query('SELECT is_builtin FROM custom_roles WHERE id = $1', [req.params.id]);
  if (!existing[0]) return res.status(404).json({ error: 'Role not found' });
  if (existing[0].is_builtin) return res.status(403).json({ error: 'Built-in roles cannot be renamed' });

  const fields = [];
  const values = [req.params.id];
  if (name        !== undefined) { values.push(String(name).trim()); fields.push(`name = $${values.length}`); }
  if (description !== undefined) { values.push(description);         fields.push(`description = $${values.length}`); }
  try {
    const { rows } = await query(
      `UPDATE custom_roles SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`, values
    );
    res.json(rows[0]);
  } catch (err) {
    duplicateName(err, res);
  }
});

// DELETE /api/v1/custom-roles/:id — people who have it lose what it gave them
// and keep whatever their other roles give.
router.delete('/:id', async (req, res) => {
  const { rows: [role] } = await query('SELECT name, is_builtin FROM custom_roles WHERE id = $1', [req.params.id]);
  if (!role) return res.status(404).json({ error: 'Role not found' });
  if (role.is_builtin) return res.status(403).json({ error: 'Built-in roles cannot be deleted' });

  const { rows: holders } = await query('SELECT user_id FROM user_roles WHERE role_id = $1', [req.params.id]);
  await withTransaction(async (client) => {
    await client.query('DELETE FROM custom_roles WHERE id = $1', [req.params.id]);
    await audit(client, req, 'role_deleted', req.params.id, { name: role.name });
  });
  await Promise.all(holders.map(h => invalidateAccess(h.user_id)));
  res.json({ deleted: req.params.id });
});

// PUT /api/v1/custom-roles/:id/permissions  body: { permissions: ['dhcp.view', ...] }
// Replaces the whole set. Ticking edit or delete adds view.
router.put('/:id/permissions', async (req, res) => {
  const permissions = readPermissions(req, res);
  if (!permissions) return;

  const { rows: [role] } = await query('SELECT id, is_locked FROM custom_roles WHERE id = $1', [req.params.id]);
  if (!role) return res.status(404).json({ error: 'Role not found' });
  if (role.is_locked) {
    return res.status(403).json({ error: 'This role is locked and always has every permission' });
  }

  await withTransaction(async (client) => {
    await savePermissions(client, role.id, permissions);
    await audit(client, req, 'role_permissions_changed', role.id, { permissions });
  });
  await invalidateAccessForRole(role.id);
  res.json({ role_id: role.id, permissions });
});

module.exports = router;
