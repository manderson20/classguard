const { Router } = require('express');
const { query } = require('../db');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { resolvePolicy, invalidatePolicy, invalidateAllPolicies } = require('../services/policyResolver');
const events = require('../events');

const router = Router();

router.use(authenticate, requirePermission('policies', { editPaths: [/./] }));

// GET /api/v1/assignments
// Optional filters: ?policy_id=&target_type=student|group|ou
router.get('/', async (req, res) => {
  const conditions = [];
  const values     = [];

  if (req.query.policy_id) {
    conditions.push(`pa.policy_id = $${values.length + 1}`);
    values.push(req.query.policy_id);
  }
  if (req.query.target_type) {
    conditions.push(`pa.target_type = $${values.length + 1}`);
    values.push(req.query.target_type);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { rows } = await query(
    `SELECT pa.*, p.name AS policy_name
     FROM policy_assignments pa
     JOIN policies p ON p.id = pa.policy_id
     ${where}
     ORDER BY pa.target_type, pa.priority DESC`,
    values
  );
  res.json(rows);
});

// POST /api/v1/assignments
// body: { policy_id, target_type: 'student'|'group'|'ou', target_id?, target_ou?, priority? }
router.post('/', async (req, res) => {
  const { policy_id, target_type, target_id = null, target_ou = null, priority = 0 } = req.body;

  if (!policy_id || !target_type) {
    return res.status(400).json({ error: 'policy_id and target_type are required' });
  }
  if (!['student','group','ou'].includes(target_type)) {
    return res.status(400).json({ error: 'target_type must be student, group, or ou' });
  }
  if (target_type !== 'ou' && !target_id) {
    return res.status(400).json({ error: 'target_id required for student/group assignments' });
  }
  if (target_type === 'ou' && !target_ou) {
    return res.status(400).json({ error: 'target_ou required for OU assignments' });
  }

  const { rows: [policy] } = await query('SELECT for_staff FROM policies WHERE id = $1', [policy_id]);
  if (policy?.for_staff) return res.status(400).json({ error: 'That policy is for staff. Apply it under Policies.' });

  // Upsert logic differs: student/group use target_id; OU uses target_ou. A
  // target has one policy per location, so a new one replaces it.
  let rows;
  if (target_type === 'ou') {
    ({ rows } = await query(
      `INSERT INTO policy_assignments (policy_id, target_type, target_id, target_ou, priority)
       VALUES ($1,$2,NULL,$3,$4)
       ON CONFLICT (target_type, target_ou, location)
       DO UPDATE SET policy_id = EXCLUDED.policy_id, priority = EXCLUDED.priority
       RETURNING *`,
      [policy_id, target_type, target_ou, priority]
    ));
  } else {
    ({ rows } = await query(
      `INSERT INTO policy_assignments (policy_id, target_type, target_id, target_ou, priority)
       VALUES ($1,$2,$3,NULL,$4)
       ON CONFLICT (target_type, target_id, location)
       DO UPDATE SET policy_id = EXCLUDED.policy_id, priority = EXCLUDED.priority
       RETURNING *`,
      [policy_id, target_type, target_id, priority]
    ));
  }

  await refresh(rows[0]);

  res.status(201).json(rows[0]);
});

// The new policy counts at once, also on devices already signed in.
async function refresh({ target_type, target_id }) {
  if (target_type !== 'student') return invalidateAllPolicies();
  await invalidatePolicy(target_id);
  events.emit('policy:updated', { studentId: target_id });
}

// DELETE /api/v1/assignments/:id
router.delete('/:id', async (req, res) => {
  const { rows } = await query(
    'DELETE FROM policy_assignments WHERE id = $1 RETURNING *',
    [req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Assignment not found' });

  await refresh(rows[0]);

  res.json({ deleted: rows[0].id });
});

// GET /api/v1/assignments/effective/:studentId
// Returns the fully-resolved policy for a specific student (admin view)
router.get('/effective/:studentId', async (req, res) => {
  const policy = await resolvePolicy(req.params.studentId);
  res.json(policy);
});

module.exports = router;
