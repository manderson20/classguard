const { Router } = require('express');
const crypto = require('crypto');
const policyLevels = require('../services/policyLevels');
const { query, withTransaction } = require('../db');
const { authenticate } = require('../middleware/auth');
const { requireSuperadmin } = require('../middleware/roles');
const { requirePermission } = require('../middleware/permissions');
const { resolvePolicy } = require('../services/policyResolver');
const { imageCheckFor } = require('../services/siteReview');
const { forChrome } = require('../services/dryRun');
const { ouWithin } = require('../services/ouMatch');
const { locationOf } = require('../services/studentLocation');
const { ACCOUNT_TYPES, can, getAccess, invalidateAccess } = require('../services/permissions');
const signIns = require('../services/signIns');
const { hashPassword } = require('../services/passwordHash');
const places = require('../services/places');
const staffFilter = require('../services/staffFilter');
const { schoolsForUsers, setManualSchools, recompute } = require('../services/schools');

const router = Router();

// Extra roles are the ones people make themselves. The built-in ones come with
// the account type (users.role), so they can't be added here.
async function validExtraRoles(roleIds) {
  if (!Array.isArray(roleIds) || roleIds.some(id => typeof id !== 'string')) return null;
  const unique = [...new Set(roleIds)];
  const { rows } = await query(
    'SELECT id FROM custom_roles WHERE id::text = ANY($1) AND NOT is_builtin', [unique]
  );
  return rows.length === unique.length ? unique : null;
}

// body: { role, account_type_id? }. A custom account type decides the role
// itself, so the two can never disagree. Returns null if either is unknown.
async function readAccountType({ role, account_type_id = null }) {
  if (!account_type_id) return ACCOUNT_TYPES.includes(role) ? { role, typeId: null } : null;
  const { rows: [type] } = await query('SELECT id, base_role FROM account_types WHERE id::text = $1', [String(account_type_id)]);
  return type ? { role: type.base_role, typeId: type.id } : null;
}

async function setExtraRoles(client, userId, roleIds) {
  await client.query('DELETE FROM user_roles WHERE user_id = $1', [userId]);
  await client.query(
    'INSERT INTO user_roles (user_id, role_id) SELECT $1, unnest($2::uuid[])', [userId, roleIds]
  );
}

// GET /api/v1/users/me/effective-policy
// Shorthand used by the Chrome extension (avoids needing to know own user ID)
router.get('/me/effective-policy', authenticate, async (req, res) => {
  // Staff only have the filter for away from school. school_device: the computer is
  // the school's, which only Chrome can tell.
  if (req.user.role !== 'student') {
    return res.json(await staffFilter.policyFor(req.user.userId, { ip: req.ip, schoolDevice: req.query.school_device === '1' }));
  }
  // From the device's address, never from what the device says.
  const policy = await resolvePolicy(req.user.userId, await locationOf(req.ip));

  // Append YouTube video rules — not cached in policyResolver to keep cache small
  let youtubeAllowVideos = [];
  let youtubeBlockVideos = [];
  if (policy?.closest) {
    ({ youtubeAllowVideos, youtubeBlockVideos } = policy); // from every level
  } else if (policy?.id) {
    const { rows } = await query(
      'SELECT video_id, action FROM youtube_video_rules WHERE policy_id = $1',
      [policy.id]
    ).catch(() => ({ rows: [] }));
    youtubeAllowVideos = rows.filter(r => r.action === 'allow').map(r => r.video_id);
    youtubeBlockVideos = rows.filter(r => r.action === 'block').map(r => r.video_id);
  }

  // Not cached with the policy, so a change in Site Review applies at the next
  // sync. Off in passive mode, like the policy's block rules.
  const imageCheck = await imageCheckFor(policy, req.user.userId).catch(() => null);

  const current = await forChrome(policy, req.user.userId);
  res.json({ ...current, youtubeAllowVideos, youtubeBlockVideos: current?.dryRun ? [] : youtubeBlockVideos, imageCheck });
});

// What a request says about the places of someone's roles. Returns the roles that
// can have a limit, and a Map with the limits to set.
async function readLimits(sent, role, extraRoles) {
  const { rows: [admin] } = role === 'admin' ? await query(`SELECT id FROM custom_roles WHERE base_role = 'admin'`) : { rows: [] };
  const roles = admin ? [...extraRoles, admin.id] : extraRoles;
  const set = new Map();
  if (sent === undefined || sent === null) return { roles, set };
  if (typeof sent !== 'object' || Array.isArray(sent)) return { error: 'limits must be an object' };
  try {
    for (const [id, limit] of Object.entries(sent)) {
      if (!roles.includes(id)) return { error: 'Only the Admin role and extra roles this person has can be limited' };
      set.set(id, await places.read(limit));
    }
  } catch (err) {
    if (!err.status) throw err;
    return { error: err.message };
  }
  return { roles, set };
}
const limitNames = (set) => Object.fromEntries([...set].map(([id, at]) => [id, at ? at.map(p => p.name) : 'whole district']));

// GET /api/v1/users
// The full list needs users.view. Pages that assign things to people need to
// look anyone up by name, so their permissions get a basic version of it.
// Everyone else sees only the students in their own classes. With Users (View) for
// some schools or OUs, the people in those are in the list with their details.
const PEOPLE_PICKERS = ['policies.view', 'filter_groups.view', 'groups.view', 'radius.view', 'vpn_config.view', 'classes.edit'];

const EXTRA_ROLES_SQL = `(
  SELECT COALESCE(json_agg(json_build_object('id', r.id, 'name', r.name) ORDER BY r.name), '[]')
  FROM user_roles ur JOIN custom_roles r ON r.id = ur.role_id WHERE ur.user_id = u.id)`;

// { id, name } of the custom account type, or NULL for a plain built-in one.
const ACCOUNT_TYPE_JSON = `(
  SELECT json_build_object('id', t.id, 'name', t.name)
  FROM account_types t WHERE t.id = u.account_type_id AND t.base_role = u.role)`;

// Why an account is off, or NULL when it's on. Only the Google sync turns
// accounts off, and since 0.56.6 no longer the ones made in ClassGuard.
const OFF_REASON = `(CASE WHEN u.is_active IS DISTINCT FROM false THEN NULL
  WHEN u.google_id LIKE 'local:%' THEN 'old_sync'
  WHEN u.google_id IS NOT NULL THEN 'google' ELSE 'unknown' END)`;

router.get('/', authenticate, requirePermission('users.view', ...PEOPLE_PICKERS, 'my_classes.view', { places: true }), async (req, res) => {
  const { userId } = req.user;
  const fullList   = can(req.user, 'users.view');
  const covered    = fullList ? null : places.limitsOf(req.user, 'users.view');
  const everyone   = fullList || PEOPLE_PICKERS.some(p => can(req.user, p));
  const { search, google_ou, role: filterRole, school_id } = req.query;
  // Capped at 500/page -- a district can have 40-50k users, and an
  // unbounded SELECT * was the previous behavior (fine at hundreds of
  // rows, not at tens of thousands: multi-MB JSON payload, slow render on
  // an unvirtualized table). 500 specifically because PolicySimulator.jsx
  // and PolicyEditor.jsx already request exactly that for their student
  // picker dropdowns -- the Users page itself defaults to 50. limit/offset
  // rather than a cursor since every other list page in this app
  // (live-view/audit, impersonation/audit) already uses the same pattern.
  const limit  = Math.min(parseInt(req.query.limit, 10)  || 50, 500);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

  const conditions = [];
  const values     = [];

  if (!everyone) {
    conditions.push(`(${places.personIn(covered, 'u.id', values)} OR u.id IN (
      SELECT cm.student_id FROM class_members cm
      JOIN classes c ON c.id = cm.class_id
      WHERE c.id IN (SELECT class_id FROM class_staff WHERE user_id = $${values.length + 1})
    ))`);
    values.push(userId);
  }

  if (search) {
    conditions.push(`(u.full_name ILIKE $${values.length + 1} OR u.email ILIKE $${values.length + 1})`);
    values.push(`%${search}%`);
  }
  if (google_ou) {
    conditions.push(ouWithin('u.google_ou', `$${values.length + 1}::text`));
    values.push(google_ou);
  }
  if (filterRole) {
    conditions.push(`u.role = $${values.length + 1}`);
    values.push(filterRole);
  }
  if (req.query.account_type_id) {
    conditions.push(`u.account_type_id::text = $${values.length + 1}`);
    values.push(String(req.query.account_type_id));
  }
  if ((fullList || (covered && !everyone)) && ['0', '1'].includes(req.query.off)) conditions.push(`u.is_active IS ${req.query.off === '1' ? '' : 'DISTINCT FROM '}false`);
  if (req.query.staff === '1') conditions.push(`u.role <> 'student'`);
  if (school_id) {
    conditions.push(`u.id IN (SELECT user_id FROM user_schools WHERE school_id = $${values.length + 1})`);
    values.push(school_id);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const shown = [...values];
  const detailed = fullList ? 'true' : places.personIn(covered, 'u.id', shown);
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.given_name, u.email, u.role, u.google_ou, u.google_id, ${detailed} AS detailed,
            u.photo_url, u.created_at, u.last_synced_at, ${OFF_REASON} AS off_reason,
            ${EXTRA_ROLES_SQL} AS extra_roles, ${ACCOUNT_TYPE_JSON} AS account_type
     FROM users u
     ${where}
     ORDER BY u.full_name
     LIMIT $${shown.length + 1} OFFSET $${shown.length + 2}`,
    [...shown, limit, offset]
  );
  const { rows: [{ count }] } = await query(
    `SELECT COUNT(*) FROM users u ${where}`, values
  );
  const basic = ({ id, full_name, email, role, google_ou }) => ({ id, full_name, email, role, google_ou });
  const own = !everyone && !covered; // only their own classes
  const known = rows.filter(r => r.detailed || own);
  const isSuper = req.user.role === 'superadmin';
  const [schoolMap, nearest, limits] = await Promise.all([
    schoolsForUsers(known.map(r => r.id)), policyLevels.nearest(known.filter(r => r.role === 'student').map(r => r.id)),
    isSuper ? places.limitsFor(rows.filter(r => r.role !== 'student').map(r => r.id)) : {}]);
  res.json({
    users: rows.map(({ detailed: inReach, ...r }) => (inReach || own
      ? { ...r, schools: schoolMap[r.id] || [], policy: nearest[r.id] || null, ...(isSuper && { role_limits: limits[r.id] || {} }) }
      : basic(r))),
    total: parseInt(count, 10),
  });
});

// ---------------------------------------------------------------------------
// POST /api/v1/users  (superadmin only)
// Local-password account creation — district staff normally arrive via
// Google Workspace sync, which is exactly why this exists: without it,
// there was no way to create ANY account (test, break-glass, or a real new
// hire) without Google sync running, and no fallback at all if Google SSO
// itself ever broke. google_id gets a 'local:<random>' placeholder, same
// scheme /auth/setup's first-run superadmin already uses, so this is just
// that same account shape, available beyond the very first user.
// ---------------------------------------------------------------------------
router.post('/', authenticate, requireSuperadmin, async (req, res) => {
  const { email, password, fullName, role: wantedRole = 'teacher', account_type_id, role_ids = [] } = req.body;

  if (!email || !password || !fullName) {
    return res.status(400).json({ error: 'email, password, and fullName are required' });
  }
  if (password.length < 10) {
    return res.status(400).json({ error: 'Password must be at least 10 characters' });
  }
  const account = await readAccountType({ role: wantedRole, account_type_id });
  if (!account) return res.status(400).json({ error: 'Unknown account type' });
  const { role, typeId } = account;
  const extraRoles = await validExtraRoles(role_ids);
  if (!extraRoles) return res.status(400).json({ error: 'Unknown role in role_ids' });
  const limits = await readLimits(req.body.limits, role, extraRoles);
  if (limits.error) return res.status(400).json({ error: limits.error });

  try {
    const hash = hashPassword(password);
    const googleId = `local:${crypto.randomBytes(8).toString('hex')}`;
    const user = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO users (google_id, email, full_name, given_name, role, role_source, password_hash, account_type_id, last_synced_at)
         VALUES ($1, $2, $3, $4, $5, 'manual', $6, $7, NOW())
         RETURNING id, email, full_name, role, created_at`,
        [googleId, email.toLowerCase().trim(), fullName, fullName.split(' ')[0], role, hash, typeId]
      );
      await setExtraRoles(client, rows[0].id, extraRoles);
      await places.save(client, rows[0].id, limits.roles, limits.set, req.user.userId);
      if (limits.set.size) {
        await client.query(`INSERT INTO audit_log (actor_id, action, target_type, target_id, details) VALUES ($1, 'user_roles_changed', 'user', $2, $3)`,
          [req.user.userId, rows[0].id, JSON.stringify({ to: role, role_ids: extraRoles, limits: limitNames(limits.set) })]);
      }
      return rows[0];
    });
    res.status(201).json(user);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'A user with that email already exists' });
    console.error('[users] create error:', err);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// PUT /api/v1/users/:id/password  (superadmin only)
// Sets or resets a local password for ANY existing user, including one that
// arrived via Google sync and has never had one — the fallback path for "I
// need to get into this account and Google SSO is the problem."
router.put('/:id/password', authenticate, requireSuperadmin, async (req, res) => {
  const { password } = req.body;
  if (!password || password.length < 10) {
    return res.status(400).json({ error: 'Password must be at least 10 characters' });
  }

  const hash = hashPassword(password);
  const { rows } = await query(
    `UPDATE users SET password_hash = $1 WHERE id = $2 RETURNING id, email, role`,
    [hash, req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'User not found' });
  await signIns.endAll(rows[0].id);
  // Whoever changes their own password stays signed in here.
  res.json({ ok: true, ...(rows[0].id === req.user.userId && { token: signIns.tokenFor(rows[0]) }) });
});

// GET /api/v1/users/:id
router.get('/:id', authenticate, requirePermission('users', { places: true }), async (req, res) => {
  if (!(await places.reaches(req.user, req.params.id, 'users.view'))) return res.status(404).json({ error: 'User not found' });
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.given_name, u.email, u.role, u.google_ou, u.google_id,
            u.photo_url, u.created_at, u.last_synced_at, ${OFF_REASON} AS off_reason, ${EXTRA_ROLES_SQL} AS extra_roles, ${ACCOUNT_TYPE_JSON} AS account_type
     FROM users u WHERE u.id = $1`,
    [req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'User not found' });
  const [schoolMap, limits] = await Promise.all([schoolsForUsers([rows[0].id]), req.user.role === 'superadmin' ? places.limitsFor([rows[0].id]) : null]);
  res.json({ ...rows[0], schools: schoolMap[rows[0].id] || [], ...(limits && { role_limits: limits[rows[0].id] || {} }) });
});

// What a role can be limited to, and who lost a place since.
router.get('/places/choices', authenticate, requireSuperadmin, async (_req, res) => res.json(await places.choices()));
router.get('/places/lost', authenticate, requireSuperadmin, async (_req, res) => res.json(await places.lost()));

// PUT /api/v1/users/:id/schools  body: { school_ids: [] }
// Sets the user's MANUAL school memberships (e.g. staff who serve several
// buildings). Memberships from Google OU rules or OneRoster are separate
// and unaffected; they're managed on the Roster Sync page.
router.put('/:id/schools', authenticate, requirePermission('users'), async (req, res) => {
  const ids = req.body.school_ids;
  if (!Array.isArray(ids) || ids.some(i => typeof i !== 'string')) {
    return res.status(400).json({ error: 'school_ids must be an array of school ids' });
  }
  const { rows } = await query('SELECT id FROM users WHERE id = $1', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'User not found' });
  await setManualSchools(req.params.id, ids);
  await recompute(); // class schools derive from their teacher's and students' schools
  const schoolMap = await schoolsForUsers([req.params.id]);
  res.json({ schools: schoolMap[req.params.id] || [] });
});

// PUT /api/v1/users/:id/roles  (superadmin only)
// body: { role, account_type_id?, role_ids: [] } — the account type plus every
// extra role.
// Permissions from all of them add together (services/permissions.js).
// limits: { <role id>: null | { schools: [id], ous: [path] } } says what a role
// covers, null for the whole district. The Admin role counts as the built-in
// role's id. A role that isn't named keeps the limit it has.
router.put('/:id/roles', authenticate, requireSuperadmin, async (req, res) => {
  const { role_ids = [] } = req.body;
  const account = await readAccountType(req.body);
  if (!account) return res.status(400).json({ error: 'Unknown account type' });
  const { role, typeId } = account;
  const extraRoles = await validExtraRoles(role_ids);
  if (!extraRoles) return res.status(400).json({ error: 'Unknown role in role_ids' });

  const limits = await readLimits(req.body.limits, role, extraRoles);
  if (limits.error) return res.status(400).json({ error: limits.error });

  const result = await withTransaction(async (client) => {
    // Locks every super admin row, so two people demoting each other at the
    // same moment can't leave the district with none.
    const { rows: supers } = await client.query(
      `SELECT id FROM users WHERE role = 'superadmin' AND is_active ORDER BY id FOR UPDATE`
    );
    const { rows: [before] } = await client.query('SELECT role, account_type_id FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!before) return { status: 404, error: 'User not found' };
    if (role !== 'superadmin' && supers.length === 1 && supers[0].id === req.params.id) {
      return { status: 409, error: 'This is the only super admin. Make someone else one first.' };
    }
    // Only a changed account type counts as a manual choice. Adding an extra
    // role to a synced teacher leaves directory sync in charge of the rest.
    await client.query(
      `UPDATE users SET role = $1::varchar, account_type_id = $3::uuid, updated_at = NOW(),
              role_source = CASE WHEN role = $1::varchar AND account_type_id IS NOT DISTINCT FROM $3::uuid
                                 THEN role_source ELSE 'manual' END
       WHERE id = $2`,
      [role, req.params.id, typeId]
    );
    await setExtraRoles(client, req.params.id, extraRoles);
    await places.save(client, req.params.id, limits.roles, limits.set, req.user.userId);
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
       VALUES ($1, 'user_roles_changed', 'user', $2, $3)`,
      [req.user.userId, req.params.id, JSON.stringify({
        from: before.role, to: role, role_ids: extraRoles,
        from_account_type: before.account_type_id, to_account_type: typeId,
        limits: limitNames(limits.set),
      })]
    );
    return { id: req.params.id, role, account_type_id: typeId, role_ids: extraRoles };
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
  await invalidateAccess(req.params.id);
  res.json(result);
});

// POST /api/v1/users/:id/turn-on
// Lets someone whose account is off sign in again. Never an account that can
// do more than the person turning it on, which would be a way to get a
// stronger account.
router.post('/:id/turn-on', authenticate, requirePermission('turn_on_accounts.edit', { places: true }), async (req, res) => {
  if (!(await places.reaches(req.user, req.params.id, 'turn_on_accounts.edit'))) return res.status(404).json({ error: 'User not found' });
  const result = await withTransaction(async (client) => {
    const { rows: [user] } = await client.query(
      `SELECT u.email, u.role, ${OFF_REASON} AS off_reason FROM users u WHERE u.id::text = $1 FOR UPDATE`, [req.params.id]);
    if (!user) return { status: 404, error: 'User not found' };
    if (!user.off_reason) return { ok: true };
    await invalidateAccess(req.params.id); // so that the check below reads today's roles
    const access = await getAccess(req.params.id);
    if (req.user.role !== 'superadmin' && (user.role === 'superadmin' || [...access.permissions, ...Object.keys(access.limits || {})].some(p => !can(req.user, p)))) {
      return { status: 403, error: 'This account can do more than yours, so you can\'t turn it on. Ask a super admin.' };
    }
    await client.query('UPDATE users SET is_active = true, updated_at = NOW() WHERE id = $1', [req.params.id]);
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, details) VALUES ($1, 'account_turned_on', 'user', $2, $3)`,
      [req.user.userId, req.params.id, JSON.stringify({ email: user.email, was_off_because: user.off_reason })]
    );
    return { ok: true };
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
  await invalidateAccess(req.params.id);
  res.json(result);
});

// GET /api/v1/users/:id/effective-policy
// Returns the fully-resolved policy for a student — used by teacher dashboard
// and DNS engine policy API endpoint.
router.get('/:id/effective-policy', authenticate, requirePermission('users.view', 'policies.view', 'my_classes.view', { places: true }), async (req, res) => {
  const { rows: user } = await query(
    'SELECT id, role FROM users WHERE id = $1',
    [req.params.id]
  );
  if (!user[0]) return res.status(404).json({ error: 'User not found' });
  if (user[0].role !== 'student') {
    return res.status(400).json({ error: 'Effective policy only applies to students' });
  }

  // With only My Classes, limited to their own students
  if (!can(req.user, 'policies.view') && !(await places.reaches(req.user, req.params.id, 'users.view'))) {
    const { rows: membership } = await query(
      `SELECT 1 FROM class_members cm
       JOIN classes c ON c.id = cm.class_id
       WHERE cm.student_id = $1 AND c.id IN (SELECT class_id FROM class_staff WHERE user_id = $2)
       LIMIT 1`,
      [req.params.id, req.user.userId]
    );
    if (!membership[0]) return res.status(403).json({ error: 'Forbidden' });
  }

  const policy = await resolvePolicy(req.params.id, req.query.location);
  // The policies it is made of: every level, or only the closest one.
  const nearest = !policy.levels && (await policyLevels.nearest([req.params.id]))[req.params.id];
  res.json({ ...policy, levels: policy.levels || (nearest ? [nearest] : []) });
});

module.exports = router;
