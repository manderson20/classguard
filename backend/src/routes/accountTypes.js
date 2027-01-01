// Account types a school adds itself, on top of the built-in ones
// (services/permissions.js). A custom type only names a group of people:
// what ClassGuard does with them follows its base_role, which is fixed when the
// type is created. Giving someone a type stays with super admins (users.js and
// the Google OU rules in settings.js).
const { Router } = require('express');
const { query, withTransaction } = require('../db');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');

const router = Router();
const manage = [authenticate, requirePermission('account_types')];

const BASE_ROLES = ['student', 'staff', 'teacher'];
const RESERVED   = new Set(['student', 'staff', 'teacher', 'admin', 'super admin', 'superadmin']);
const MAX_NAME   = 60;
const UUID       = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Returns { name } or { error }.
function readName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name) return { error: 'Enter a name' };
  if (name.length > MAX_NAME) return { error: `Keep the name under ${MAX_NAME + 1} characters` };
  if (RESERVED.has(name.toLowerCase())) return { error: `"${name}" is a built-in account type` };
  return { name };
}
const readDescription = (value) => (typeof value === 'string' && value.trim().slice(0, 300)) || null;

const audit = (client, req, action, id, details) => client.query(
  `INSERT INTO audit_log (actor_id, action, target_type, target_id, details) VALUES ($1, $2, 'account_type', $3, $4)`,
  [req.user.userId, action, id, JSON.stringify(details)]
);

const duplicateName = (err, res) => {
  if (err.code !== '23505') throw err;
  res.status(409).json({ error: 'An account type with this name already exists' });
};

router.param('id', (req, res, next, id) => {
  if (!UUID.test(id)) return res.status(404).json({ error: 'Account type not found' });
  next();
});

// GET /api/v1/account-types — the names also label people on Users and in the
// Google OU rules, so those pages' permissions are enough to read them.
router.get('/', authenticate, requirePermission('account_types.view', 'users.view', 'integrations.view', { places: true }), async (req, res) => {
  const { rows } = await query(
    `SELECT t.id, t.name, t.description, t.base_role,
            (SELECT COUNT(*)::int FROM users u WHERE u.account_type_id = t.id AND u.role = t.base_role) AS user_count
     FROM account_types t ORDER BY LOWER(t.name)`
  );
  res.json(rows);
});

// POST /api/v1/account-types  body: { name, description?, base_role }
router.post('/', ...manage, async (req, res) => {
  const { name, error } = readName(req.body.name);
  if (error) return res.status(400).json({ error });
  const { base_role } = req.body;
  if (!BASE_ROLES.includes(base_role)) {
    return res.status(400).json({ error: 'Choose whether to treat these people as students, staff or teachers' });
  }
  try {
    const type = await withTransaction(async (client) => {
      const { rows: [created] } = await client.query(
        'INSERT INTO account_types (name, description, base_role) VALUES ($1,$2,$3) RETURNING id, name, description, base_role',
        [name, readDescription(req.body.description), base_role]
      );
      await audit(client, req, 'account_type_created', created.id, { name, base_role });
      return created;
    });
    res.status(201).json({ ...type, user_count: 0 });
  } catch (err) {
    duplicateName(err, res);
  }
});

// PATCH /api/v1/account-types/:id  body: { name, description? }
router.patch('/:id', ...manage, async (req, res) => {
  const { name, error } = readName(req.body.name);
  if (error) return res.status(400).json({ error });
  if (req.body.base_role !== undefined) {
    return res.status(400).json({ error: 'How a type is treated can\'t change. Add a new type and move people to it.' });
  }
  try {
    const type = await withTransaction(async (client) => {
      const { rows: [saved] } = await client.query(
        `UPDATE account_types SET name = $2, description = $3, updated_at = NOW()
         WHERE id = $1 RETURNING id, name, description, base_role`,
        [req.params.id, name, readDescription(req.body.description)]
      );
      if (saved) await audit(client, req, 'account_type_changed', saved.id, { name });
      return saved;
    });
    if (!type) return res.status(404).json({ error: 'Account type not found' });
    res.json(type);
  } catch (err) {
    duplicateName(err, res);
  }
});

// DELETE /api/v1/account-types/:id — its people, and any OU rule that names it,
// fall back to the built-in type it was based on.
router.delete('/:id', ...manage, async (req, res) => {
  const type = await withTransaction(async (client) => {
    const { rows: [gone] } = await client.query('DELETE FROM account_types WHERE id = $1 RETURNING name, base_role', [req.params.id]);
    if (gone) await audit(client, req, 'account_type_deleted', req.params.id, gone);
    return gone;
  });
  if (!type) return res.status(404).json({ error: 'Account type not found' });
  res.json({ deleted: req.params.id });
});

module.exports = router;
