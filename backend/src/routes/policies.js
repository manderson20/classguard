const { Router }     = require('express');
const multer         = require('multer');
const { query, withTransaction } = require('../db');
const { authenticate }   = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { can } = require('../services/permissions');
const { invalidateAllPolicies, studentsPerPolicy, staffPerPolicy, subnetPolicies } = require('../services/policyResolver');
const { stillOpen } = require('../services/siteAccess');
const { parseCsv, classifyRows, classifyUrl, isValidUrlPattern } = require('../services/goguardianImport');
const { getCategoryForDomain, isBlocklisted } = require('../services/categoryLookup');
const policyLevels = require('../services/policyLevels');
const { siteRule, districtBlock, closest } = require('../services/siteRules');
const { teacherOwnsStudent } = require('../services/teacherRoster');
const { whyChromeBlocked } = require('../services/passiveMode');
const { schoolSubnets } = require('../services/studentLocation');
const { parseAccountDomains, schoolDomains } = require('../services/googleAccounts');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const router = Router();

// ---------------------------------------------------------------------------
// POST /api/v1/policies/simulate  — filter simulator
// Registered before the blanket admin-only router.use() below so teachers
// can reach it too (Teacher Live View Phase 3 — "test a URL" from the
// active-lesson view). A teacher may only simulate against a student on
// their own roster, and may not probe an arbitrary policy_id directly —
// that's an admin-only capability for testing a policy still being drafted.
// ---------------------------------------------------------------------------
router.post('/simulate', authenticate, requirePermission('policies.view', 'my_filters.view', 'my_classes.view'), async (req, res) => {
  // location: 'on_campus' or 'off_campus', for a student. At home only Chrome filters.
  // address: a device or network at school, instead of a student.
  const { student_id, policy_id, domain: rawDomain } = req.body;
  let address;
  try { address = policyMap.networkAddress(req.body.address); } catch (err) { return res.status(400).json({ error: err.message }); }
  const location = ['on_campus', 'off_campus'].includes(req.body.location) ? req.body.location : null;
  if (!rawDomain) return res.status(400).json({ error: 'domain required' });

  if (!can(req.user, 'policies.view')) {
    if (policy_id) return res.status(400).json({ error: 'policy_id simulation is admin-only' });
    if (student_id && !(await teacherOwnsStudent(req.user.userId, student_id))) {
      return res.status(403).json({ error: 'Not your student' });
    }
  }

  const domain = rawDomain.trim().toLowerCase().replace(/\.$/, '').replace(/^https?:\/\//, '').split('/')[0];
  const trace  = [];

  const { resolvePolicy, resolveNetworkPolicy, buildResolvedPolicy, explainPolicyChain } = require('../services/policyResolver');
  // Display-only context for "why was this blocked" UIs — the precedence
  // chain (student/group/OU/default) this student resolves to, independent
  // of which policy actually decided the block below (see explainPolicyChain's
  // own `note` field for why those usually differ).
  const policyChain = student_id ? await explainPolicyChain(student_id, location || 'any') : null;

  let policy;
  let siteAccess = [];
  let lesson = null;
  if (policy_id) {
    // Explicit policy override — test a domain against one specific policy
    // directly, skipping student/network resolution entirely. Useful for
    // checking a policy's own rules in isolation before assigning it to
    // anyone (e.g. while still drafting it).
    const { rows: policyRows } = await query('SELECT * FROM policies WHERE id = $1', [policy_id]);
    if (!policyRows[0]) return res.status(404).json({ error: 'Policy not found' });
    policy = await policyLevels.isOn() ? await policyLevels.policyAlone(policy_id) : await buildResolvedPolicy(policyRows[0]);
    trace.push({ step: 'policy_resolved', policy_name: policy.name, mode: policy.mode || 'standard', detail: 'Manually selected — student/network resolution skipped' });
  } else if (student_id) {
    // Resolve the effective policy — must mirror dns-engine/src/resolver.js's
    // own fallback exactly (lines ~67-78): a student's OU policy only applies
    // while it's in penalty_box mode, and a class only adds its own limits; otherwise (and always, for an
    // unidentified device — no student_id) the network-wide DNS floor policy
    // is what actually gets enforced. resolvePolicy(null) on its own returns
    // a much narrower "default passthrough" with no domain rules at all, which
    // made every "no student selected" simulation diverge from real traffic.
    const ouPolicy = await resolvePolicy(student_id, location || 'any');
    lesson = ouPolicy;
    policy = ouPolicy?.mode === 'penalty_box'
      ? ouPolicy
      : await resolveNetworkPolicy();
    siteAccess = [...(ouPolicy?.siteAccess || []), ...(policy.siteAccess || [])];
    trace.push({ step: 'policy_resolved', policy_name: policy?.name || '(network floor)', mode: policy?.mode || 'standard' });
  } else {
    policy = await resolveNetworkPolicy(address);
    siteAccess = policy.siteAccess || [];
    trace.push({ step: 'policy_resolved', policy_name: policy?.name || '(network floor)', mode: policy?.mode || 'standard' });
  }

  // What the network lets through, the student's own policy can still block in
  // Chrome. Passive Mode isn't looked at here, like in the rest of the trace.
  const send = async (answer) => {
    if (student_id && !policy_id && !answer.blocked && policy?.mode === 'standard') {
      const reason = await whyChromeBlocked(student_id, `https://${domain}/`, null, { place: location }).catch(() => null);
      trace.push({ step: 'chrome', result: reason ? 'blocked' : 'allowed', reason });
      if (reason) Object.assign(answer, { blocked: true, reason });
    }
    res.json(answer);
  };

  if (student_id && !policy_id && location === 'off_campus') {
    const reason = ['penalty_box', 'lockdown'].includes(lesson?.mode) && !(lesson.resolvedAllowDomains || []).some(d => domain === d || domain.endsWith(`.${d}`))
      ? lesson.mode : await whyChromeBlocked(student_id, `https://${domain}/`, null, { place: location });
    trace.length = 0;
    trace.push({ step: 'chrome', result: reason ? 'blocked' : 'allowed', reason });
    return res.json({ blocked: !!reason, reason: reason || 'allowed', domain, trace, policy_chain: policyChain });
  }

  // Global allowlist (admin "AI/Allowlist" overrides) — checked first, before
  // even lesson_mode/penalty_box, same precedence as resolver.js step 4.
  const { rows: globalAllowRows } = await query(`SELECT domain, in_lessons FROM allowlist_overrides`);
  const inClass = policy?.mode === 'penalty_box' || lesson?.mode === 'lesson' || lesson?.lessonDenyDomains?.length || lesson?.lessonBlockedCategories?.length;
  const globalOverrideMatch = globalAllowRows.find(r => (r.in_lessons || !inClass) && (domain === r.domain || domain.endsWith(`.${r.domain}`)));
  if (globalOverrideMatch && !(policy.closest && siteRule(domain, policy) === 'deny')) {
    trace.push({ step: 'global_allowlist', result: 'allowed', matched: globalOverrideMatch.domain });
    return send({ blocked: false, reason: 'global_allowlist', domain, trace, policy_chain: policyChain });
  }
  trace.push({ step: 'global_allowlist', result: 'no_match' });

  // The class a student is in. A site it lets through still has to pass the
  // school's rules below.
  const inList = list => (list || []).some(e => domain === e || domain.endsWith(`.${e}`));
  if (lesson?.mode === 'lesson' && !inList(lesson.resolvedAllowDomains)) {
    const school = inList(lesson.lessonSchoolBlocked);
    trace.push({ step: 'lesson_mode', result: 'blocked', reason: school ? 'On the class filter, but the school blocks it' : 'Not on the class filter' });
    return send({ blocked: true, reason: 'lesson_mode', domain, trace, policy_chain: policyChain });
  }
  if (lesson?.mode !== 'lesson' && !inList(lesson?.lessonAllowDomains) && (inList(lesson?.lessonDenyDomains)
      || (lesson?.lessonBlockedCategories?.length && lesson.lessonBlockedCategories.includes(await getCategoryForDomain(domain))))) {
    trace.push({ step: 'lesson_mode', result: 'blocked', reason: 'Blocked by the class filter' });
    return send({ blocked: true, reason: 'lesson_mode', domain, trace, policy_chain: policyChain });
  }
  if (lesson?.mode === 'lesson') trace.push({ step: 'lesson_mode', result: 'no_match', reason: 'On the class filter' });

  // Penalty box — like resolver.js, the policy's allow list (which carries
  // the sites approved for this restriction via "Allow site…") is checked
  // before the penalty block.
  if (policy?.mode === 'penalty_box') {
    const allowedMatch = (policy.resolvedAllowDomains || []).find(e => domain === e || domain.endsWith(`.${e}`));
    if (allowedMatch) {
      trace.push({ step: 'penalty_box', result: 'allowed', matched: allowedMatch });
      return send({ blocked: false, reason: 'penalty_box_allowed_site', domain, trace, policy_chain: policyChain });
    }
    trace.push({ step: 'penalty_box', result: 'blocked' });
    return send({ blocked: true, reason: 'penalty_box', domain, trace, policy_chain: policyChain });
  }

  // Per-policy allow-list
  const rule = siteRule(domain, policy);
  const fromDistrict = rule === 'allow' && await districtBlock(domain, policy, { isBlocklisted, category: getCategoryForDomain });
  if (fromDistrict) {
    trace.push({ step: 'district_policy', result: 'blocked', reason: fromDistrict });
    return send({ blocked: true, reason: fromDistrict, domain, trace, policy_chain: policyChain });
  }
  if (rule === 'allow') {
    trace.push({ step: 'allow_list', result: 'allowed', matched: domain });
    return send({ blocked: false, reason: 'allow_list', domain, trace, policy_chain: policyChain });
  }
  trace.push({ step: 'allow_list', result: 'no_match' });

  // Opened for this student, a policy or the district by an approved unblock request
  const opened = stillOpen(siteAccess).find(host => domain === host || domain.endsWith(`.${host}`));
  if (opened) {
    trace.push({ step: 'unblock_request', result: 'allowed', matched: opened });
    return send({ blocked: false, reason: 'unblock_request', domain, trace, policy_chain: policyChain });
  }

  // Explicit deny list
  const denyMatch = closest(domain, policy.resolvedDenyDomains);
  if (denyMatch) {
    trace.push({ step: 'deny_list', result: 'blocked', matched: denyMatch });
    return send({ blocked: true, reason: 'deny_list', matched: denyMatch, domain, trace, policy_chain: policyChain });
  }
  trace.push({ step: 'deny_list', result: 'no_match' });

  // Blocklist check
  const redis = require('../redis');
  const parts  = domain.split('.');
  const checks = [];
  for (let i = 0; i < parts.length - 1; i++) checks.push(parts.slice(i).join('.'));
  let blocklisted = false;
  for (const check of checks) {
    const listed = (await Promise.all((policy.blocklistIds?.map(id => `classguard:blocklist:${id}`) || ['classguard:blocklist'])
      .map(key => redis.sismember(key, check).catch(() => 0)))).some(Boolean);
    if (listed) { blocklisted = true; trace.push({ step: 'blocklist', result: 'blocked', matched: check }); break; }
  }
  if (!blocklisted) trace.push({ step: 'blocklist', result: 'no_match' });
  if (blocklisted) return send({ blocked: true, reason: 'blocklist', domain, trace, policy_chain: policyChain });

  // Category check
  const CATEGORY_KEY = 'classguard:domain:category';
  const catPipeline  = redis.pipeline();
  for (const c of checks) catPipeline.hget(CATEGORY_KEY, c);
  const catResults = await catPipeline.exec().catch(() => []);
  const catHit     = catResults.find(([e, v]) => !e && v);
  const category   = catHit?.[1] || null;

  if (category) {
    const blockedCats = policy?.blockedCategories || [];
    const allowedCats = policy?.allowedCategories || [];
    if (blockedCats.includes(category)) {
      trace.push({ step: 'category', result: 'blocked', category });
      return send({ blocked: true, reason: `category:${category}`, category, domain, trace, policy_chain: policyChain });
    }
    if (allowedCats.includes(category)) {
      trace.push({ step: 'category', result: 'allowed', category });
    } else {
      trace.push({ step: 'category', result: 'not_blocked', category });
    }
  } else {
    trace.push({ step: 'category', result: 'uncategorized' });
  }

  trace.push({ step: 'upstream', result: 'allowed' });
  await send({ blocked: false, reason: 'allowed', category, domain, trace, policy_chain: policyChain });
});

// ---------------------------------------------------------------------------
// Policy Inheritance: preview, and switching it on or off
// (before the Policies permission below: it has its own)
// ---------------------------------------------------------------------------
const inheritance = require('../services/policyInheritance');
const policyMap = require('../services/policyMap');
const bookmarks = require('../services/bookmarks');
const answer = work => async (req, res) => {
  try { res.json(await work(req)); } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
};
router.get('/inheritance', authenticate, requirePermission('policy_inheritance.view'), answer(req => inheritance.preview(req.query.student || null)));
router.get('/inheritance/:group/visited', authenticate, requirePermission('policy_inheritance.view'), answer(req => inheritance.visited(req.params.group)));
router.put('/inheritance', authenticate, requirePermission('policy_inheritance.edit'), answer((req) => {
  if (typeof req.body.on !== 'boolean') throw Object.assign(new Error('Choose on or off'), { status: 400 });
  return inheritance.turn(req.body.on, req.user.userId);
}));

// Policy Map: every level, and where each part of a policy comes from
const mapView = [authenticate, requirePermission('policies.view')];
router.get('/map', ...mapView, answer(req => policyMap.map({ names: can(req.user, 'users.view') })));
router.get('/map/ou', ...mapView, answer(req => policyMap.forOu(req.query.path, req.query.place, req.query.for)));
router.get('/map/policy/:id', ...mapView, answer(req => policyMap.forPolicy(req.params.id, req.query.assignment)));
router.get('/map/student/:id', ...mapView, answer(req => policyMap.forStudent(req.params.id, req.query.place, req.query.site)));
router.post('/map/move', authenticate, requirePermission('policies.edit'), answer(req => policyMap.move(req.body, req.user.userId)));

router.get('/map/network', ...mapView, answer(req => policyMap.forNetwork(req.query.address, req.query.site)));

// District Allow List: websites that open for everyone, whether or not policies
// inherit. Part of the District policy.
const editPolicies = [authenticate, requirePermission('policies.edit')];
router.get('/allow-list', ...mapView, answer(async () => (await query(
  `SELECT a.domain, a.notes, a.in_lessons, a.added_at, u.full_name AS added_by_name
   FROM allowlist_overrides a LEFT JOIN users u ON u.id = a.added_by ORDER BY a.domain`)).rows));
router.post('/allow-list', ...editPolicies, answer(async (req) => {
  const { domain, notes, in_lessons: inLessons } = req.body;
  const site = classifyUrl(String(domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]);
  if (site.kind !== 'domain') throw Object.assign(new Error('Type a whole website, such as example.org'), { status: 400 });
  const { rows } = await query(
    // A website that is there already keeps its switch, unless the request sets it.
    `INSERT INTO allowlist_overrides (domain, source, notes, added_by, in_lessons) VALUES ($1, 'manual', $2, $3, COALESCE($4, false))
     ON CONFLICT (domain) DO UPDATE SET notes = COALESCE(EXCLUDED.notes, allowlist_overrides.notes), in_lessons = COALESCE($4, allowlist_overrides.in_lessons) RETURNING domain, notes, in_lessons`,
    [site.value, String(notes || '').slice(0, 500) || null, req.user.userId, typeof inLessons === 'boolean' ? inLessons : null]);
  await auditAllowList(req, 'allow_list_added', rows[0]);
  return rows[0];
}));
router.patch('/allow-list/:domain', ...editPolicies, answer(async (req) => {
  if (typeof req.body.in_lessons !== 'boolean') throw Object.assign(new Error('Choose on or off'), { status: 400 });
  const { rows } = await query('UPDATE allowlist_overrides SET in_lessons = $2 WHERE domain = $1 RETURNING domain, notes, in_lessons', [req.params.domain, req.body.in_lessons]);
  if (!rows[0]) throw Object.assign(new Error('Website not found'), { status: 404 });
  await auditAllowList(req, 'allow_list_changed', rows[0]);
  return rows[0];
}));
router.delete('/allow-list/:domain', ...editPolicies, answer(async (req) => {
  const { rows } = await query('DELETE FROM allowlist_overrides WHERE domain = $1 RETURNING domain', [req.params.domain]);
  if (rows[0]) await auditAllowList(req, 'allow_list_removed', rows[0]);
  return { deleted: !!rows[0] };
}));
async function auditAllowList(req, action, details) {
  await query(`INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, $2, 'policy', $3)`, [req.user.userId, action, JSON.stringify(details)]);
  await invalidateAllPolicies();
}

// Google Managed Bookmarks: what the last sync found, and syncing now
router.get('/bookmarks', ...mapView, answer(() => bookmarks.status()));
router.post('/bookmarks/sync', ...editPolicies, answer(req => bookmarks.sync(req.user.userId)));

// Filter Groups assigns policies, so it needs their names, but not the rest.
router.get('/', authenticate, requirePermission('policies.view', 'filter_groups.view'), async (req, res, next) => {
  if (can(req.user, 'policies.view')) return next();
  const { rows } = await query('SELECT id, name, for_staff FROM policies ORDER BY is_default DESC, name');
  res.json(rows);
});

// Taking one rule, list or assignment off a policy is an edit; only removing
// the policy itself is a delete.
router.use(authenticate, requirePermission('policies', { editPaths: [/^\/[^/]+\/[^/]+\//] }));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
async function getDefaultPolicyId() {
  const { rows } = await query("SELECT value FROM settings WHERE key = 'default_policy_id'");
  return rows[0]?.value || null;
}

async function setDefaultPolicy(policyId) {
  await query(
    `INSERT INTO settings (key, value) VALUES ('default_policy_id', $1)
     ON CONFLICT (key) DO UPDATE SET value = $1`,
    [policyId]
  );
  await query('UPDATE policies SET is_default = false');
  await query('UPDATE policies SET is_default = true WHERE id = $1', [policyId]);
}

async function setNetworkPolicy(policyId) {
  await query('UPDATE policies SET is_network_policy = false');
  await query('UPDATE policies SET is_network_policy = true WHERE id = $1', [policyId]);
}

// ---------------------------------------------------------------------------
// GET /api/v1/policies/ou-list
// Returns the full OU tree synced from Google (settings.google_ous, written
// by syncOrgUnits — every OU in the account, even ones with zero users
// currently synced into our DB) plus, as a fallback for installs that have
// never run an OU sync, whatever's visible from synced users/assignments.
// (must come before /:id)
// ---------------------------------------------------------------------------
router.get('/ou-list', async (req, res) => {
  res.json(await policyMap.ouPaths());
});

// ---------------------------------------------------------------------------
// GET /api/v1/policies/google-domains
// Email domains this school uses, to suggest in the policy editor.
// (must come before /:id)
// ---------------------------------------------------------------------------
router.get('/google-domains', async (req, res) => {
  res.json(await schoolDomains());
});

// ---------------------------------------------------------------------------
// GET /api/v1/policies/oncampus-subnets
// Leaf IPAM subnets (no children) — used by the DNS engine to classify a
// student's current source IP as on_campus vs off_campus for location-aware
// policy assignments. Parent/organizational containers (10.0.0.0/8 etc.) are
// excluded so a public/home IP that happens to fall in a broad RFC1918 range
// never gets misclassified as on-campus.
// ---------------------------------------------------------------------------
router.get('/oncampus-subnets', async (req, res) => {
  res.json(await schoolSubnets());
});

// ---------------------------------------------------------------------------
// GET /api/v1/policies/network-policy
// The single network-wide DNS floor policy (is_network_policy = true),
// fully resolved — consumed by the DNS engine for EVERY query regardless of
// identity. Falls back to the bare default-blocked-categories passthrough if
// no policy has been designated as the network policy yet.
// (must come before /:id)
// ---------------------------------------------------------------------------
router.get('/network-policy', async (req, res) => {
  const { resolveNetworkPolicy } = require('../services/policyResolver');
  const policy = await resolveNetworkPolicy();
  res.json(policy);
});

// ---------------------------------------------------------------------------
// GET /api/v1/policies/subnet-assignments
// Full resolved policy per subnet — consumed by the DNS engine
// (must come before /:id)
// ---------------------------------------------------------------------------
router.get('/subnet-assignments', async (req, res) => {
  res.json(await subnetPolicies());
});

// ---------------------------------------------------------------------------
// GET /api/v1/policies
// ---------------------------------------------------------------------------
router.get('/', async (req, res) => {
  const { rows } = await query(`
    SELECT p.*,
           COUNT(DISTINCT pa.id)::int  AS assignment_count,
           COUNT(DISTINCT pdr.id)::int AS rule_count
    FROM policies p
    LEFT JOIN policy_assignments   pa  ON pa.policy_id  = p.id
    LEFT JOIN policy_domain_rules  pdr ON pdr.policy_id = p.id
    GROUP BY p.id
    ORDER BY p.is_default DESC, p.name
  `);
  // These block every site that isn't listed, so the page says who gets them.
  const strict = rows.filter(p => p.default_action === 'block' && p.mode === 'standard');
  if (strict.length) {
    const [students, staff] = await Promise.all([studentsPerPolicy(), staffPerPolicy()]);
    for (const p of strict) p.student_count = (p.for_staff ? staff : students)[p.id] || 0;
  }
  res.json(rows);
});

// ---------------------------------------------------------------------------
// GET /api/v1/policies/:id  (full policy with all sub-resources)
// ---------------------------------------------------------------------------
router.get('/:id', async (req, res) => {
  const { rows: [policy] } = await query('SELECT * FROM policies WHERE id = $1', [req.params.id]);
  if (!policy) return res.status(404).json({ error: 'Policy not found' });

  const [domainRules, urlRules, blocklists, categoryRules, assignments, youtubeVideoRules] = await Promise.all([
    query('SELECT * FROM policy_domain_rules WHERE policy_id = $1 ORDER BY rule_type, domain', [req.params.id]),
    query('SELECT * FROM policy_url_rules WHERE policy_id = $1 ORDER BY rule_type, pattern', [req.params.id]),
    query(
      `SELECT pbl.source_id, bs.name, bs.url, bs.domain_count
       FROM policy_blocklists pbl
       JOIN blocklist_sources bs ON bs.id = pbl.source_id
       WHERE pbl.policy_id = $1`,
      [req.params.id]
    ),
    query(
      `SELECT pcr.id, pcr.action, wc.slug, wc.name AS category_name, wc.risk_level, wc.is_blocked_default
       FROM policy_category_rules pcr
       JOIN website_categories wc ON wc.id = pcr.category_id
       WHERE pcr.policy_id = $1
       ORDER BY wc.sort_order`,
      [req.params.id]
    ),
    query(
      `SELECT pa.*,
              pa.target_subnet::text AS target_subnet_str,
              CASE pa.target_type
                WHEN 'student' THEN u.full_name
                WHEN 'group'   THEN g.name
                WHEN 'ou'      THEN pa.target_ou
                WHEN 'subnet'  THEN pa.target_subnet::text
                ELSE pa.target_ou
              END AS target_name
       FROM policy_assignments pa
       LEFT JOIN users  u ON pa.target_type = 'student' AND u.id = pa.target_id
       LEFT JOIN groups g ON pa.target_type = 'group'   AND g.id = pa.target_id
       WHERE pa.policy_id = $1
       ORDER BY pa.target_type, target_name`,
      [req.params.id]
    ),
    query(
      `SELECT * FROM youtube_video_rules WHERE policy_id = $1 ORDER BY added_at DESC`,
      [req.params.id]
    ),
  ]);

  res.json({
    ...policy,
    domainRules:      domainRules.rows,
    urlRules:         urlRules.rows,
    blocklists:       blocklists.rows,
    categoryRules:    categoryRules.rows,
    assignments:      assignments.rows,
    youtubeVideoRules: youtubeVideoRules.rows,
  });
});

// ---------------------------------------------------------------------------
// POST /api/v1/policies  — create
// ---------------------------------------------------------------------------
// What a policy doesn't set comes from the level above it, when policies inherit.
const settingsIn = body => Object.entries(policyLevels.SETTINGS).filter(([, { columns }]) => columns.some(c => Object.hasOwn(body, c))).map(([name]) => name);
const cleanInherits = list => Object.keys(policyLevels.SETTINGS).filter(name => list.includes(name));

router.post('/', async (req, res) => {
  const {
    name,
    description       = null,
    mode              = 'standard',
    safe_search       = true,
    youtube_restricted = 'moderate',
    block_page_message = null,
    block_ai_overviews = false,
    block_ai_mode      = false,
    block_google_lens  = false,
    is_default        = false,
    for_staff         = false,
  } = req.body;
  if (for_staff === true && is_default) return res.status(400).json({ error: STAFF_ONLY_OU });
  if (!name) return res.status(400).json({ error: 'name is required' });

  const { rows: [policy] } = await query(
    `INSERT INTO policies
       (name, description, mode, safe_search, youtube_restricted, block_page_message,
        block_ai_overviews, block_ai_mode, block_google_lens, created_by, inherits, for_staff)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [name, description, mode, safe_search, youtube_restricted, block_page_message,
     block_ai_overviews, block_ai_mode, block_google_lens, req.user?.id || null,
     Object.keys(policyLevels.SETTINGS).filter(name => !settingsIn(req.body).includes(name)), for_staff === true]
  );

  if (is_default) {
    await setDefaultPolicy(policy.id);
    await invalidateAllPolicies();
  }

  res.status(201).json({ ...policy, is_default: !!is_default });
});

// ---------------------------------------------------------------------------
// PATCH /api/v1/policies/:id  — update settings
// ---------------------------------------------------------------------------
// Who a policy applies to: students, or staff. Its OUs go along. Groups, single
// students and networks only work for a student policy.
const STAFF_ONLY_OU = 'A policy for staff can only apply to OUs. The District policy and school networks already cover everyone.';
async function setForStaff(id, staff) {
  await withTransaction(async (client) => {
    const { rows: [policy] } = await client.query(
      `SELECT for_staff, is_network_policy, id::text = (SELECT value FROM settings WHERE key = 'default_policy_id') AS district FROM policies WHERE id = $1 FOR UPDATE`, [id]);
    if (!policy || policy.for_staff === staff) return;
    const { rows: places } = await client.query(
      `SELECT target_type, target_ou, EXISTS (SELECT 1 FROM policy_assignments b WHERE b.target_type = $2 AND b.target_ou = a.target_ou AND b.location = a.location) AS taken
       FROM policy_assignments a WHERE policy_id = $1`, [id, staff ? 'staff_ou' : 'ou']);
    const refuse = message => { throw Object.assign(new Error(message), { status: 400 }); };
    if (staff && (policy.district || policy.is_network_policy)) refuse(STAFF_ONLY_OU);
    if (staff && places.some(p => p.target_type !== 'ou')) refuse('Under Applied To, first remove the groups, students and networks. A policy for staff can only apply to OUs.');
    const taken = places.find(p => p.taken);
    if (taken) refuse(`${taken.target_ou} already has another policy for ${staff ? 'staff' : 'students'}. Remove one of them there first.`);
    await client.query(`UPDATE policy_assignments SET target_type = $2 WHERE policy_id = $1 AND target_type IN ('ou', 'staff_ou')`, [id, staff ? 'staff_ou' : 'ou']);
    await client.query('UPDATE policies SET for_staff = $2, updated_at = NOW() WHERE id = $1', [id, staff]);
  });
}

router.patch('/:id', async (req, res) => {
  try {
    const after = typeof req.body.for_staff === 'boolean' ? req.body.for_staff : null;
    if (after !== null) await setForStaff(req.params.id, after);
    if ((req.body.is_default === true || req.body.is_network_policy === true)
      && (await query('SELECT 1 FROM policies WHERE id = $1 AND for_staff', [req.params.id])).rows[0]) return res.status(400).json({ error: STAFF_ONLY_OU });
  } catch (err) {
    if (!err.status) throw err;
    return res.status(err.status).json({ error: err.message });
  }

  const allowed = ['name','description','mode','safe_search','youtube_restricted','block_page_message','youtube_categories','block_direct_ip','default_action',
    'block_ai_overviews','block_ai_mode','block_google_lens',
    'limit_google_accounts','google_account_domains','allow_bookmarks'];
  const fields  = Object.keys(req.body).filter(k => allowed.includes(k));

  if (fields.includes('google_account_domains')) {
    const { domains, error } = parseAccountDomains(req.body.google_account_domains);
    if (error) return res.status(400).json({ error });
    req.body.google_account_domains = domains;
  }
  if (fields.includes('google_account_domains') || fields.includes('limit_google_accounts')) {
    const { rows } = await query('SELECT limit_google_accounts, google_account_domains FROM policies WHERE id = $1', [req.params.id]);
    const after = { ...rows[0], ...req.body };
    if (rows[0] && after.limit_google_accounts && !after.google_account_domains.length) {
      return res.status(400).json({ error: 'Add at least one school domain to limit Google accounts' });
    }
  }

  if (req.body.is_default === false && await getDefaultPolicyId() === req.params.id && await policyLevels.isOn()) {
    return res.status(400).json({ error: 'Policies inherit from this one. Choose another District policy instead.' });
  }
  if (Array.isArray(req.body.inherits)) {
    req.body.inherits = cleanInherits(req.body.inherits);
    fields.push('inherits');
  } else if (settingsIn(req.body).length) { // setting a value here ends inheriting it
    const { rows } = await query('SELECT inherits FROM policies WHERE id = $1', [req.params.id]);
    req.body.inherits = (rows[0]?.inherits || []).filter(name => !settingsIn(req.body).includes(name));
    fields.push('inherits');
  }

  let policy;
  if (fields.length > 0) {
    const sets   = fields.map((f, i) => `${f} = $${i + 2}`).join(', ');
    const values = fields.map(f => req.body[f]);
    const { rows } = await query(
      `UPDATE policies SET ${sets}, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [req.params.id, ...values]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Policy not found' });
    policy = rows[0];
  } else {
    const { rows } = await query('SELECT * FROM policies WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Policy not found' });
    policy = rows[0];
  }

  if (typeof req.body.is_default === 'boolean') {
    if (req.body.is_default) {
      await setDefaultPolicy(req.params.id);
      policy.is_default = true;
    } else {
      const defaultId = await getDefaultPolicyId();
      if (defaultId === req.params.id) {
        await query("DELETE FROM settings WHERE key = 'default_policy_id'");
        await query('UPDATE policies SET is_default = false WHERE id = $1', [req.params.id]);
        policy.is_default = false;
      }
    }
  }

  if (typeof req.body.is_network_policy === 'boolean') {
    if (req.body.is_network_policy) {
      await setNetworkPolicy(req.params.id);
      policy.is_network_policy = true;
    } else {
      await query('UPDATE policies SET is_network_policy = false WHERE id = $1', [req.params.id]);
      policy.is_network_policy = false;
    }
  }

  await invalidateAllPolicies();
  // The first policy that uses bookmarks fetches them, and later ones once a night.
  if (req.body.allow_bookmarks === true && !(await bookmarks.status()).synced_at) bookmarks.sync(req.user?.userId).catch(err => console.error('[sync] bookmarks:', err.message));
  res.json(policy);
});

// ---------------------------------------------------------------------------
// DELETE /api/v1/policies/:id
// ---------------------------------------------------------------------------
router.delete('/:id', async (req, res) => {
  const defaultId = await getDefaultPolicyId();
  if (defaultId === req.params.id) {
    return res.status(400).json({ error: 'Cannot delete the district default policy' });
  }
  const { rows } = await query('DELETE FROM policies WHERE id = $1 RETURNING id', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Policy not found' });
  await invalidateAllPolicies();
  res.json({ deleted: rows[0].id });
});

// ---------------------------------------------------------------------------
// POST /api/v1/policies/:id/clone
// ---------------------------------------------------------------------------
router.post('/:id/clone', async (req, res) => {
  const result = await withTransaction(async (client) => {
    const { rows: [src] } = await client.query('SELECT * FROM policies WHERE id = $1', [req.params.id]);
    if (!src) return null;

    // Everything except whose default it is. Who it is assigned to isn't copied either.
    const columns = Object.keys(src).filter(c => !['id', 'name', 'is_default', 'is_network_policy', 'created_by', 'created_at', 'updated_at'].includes(c));
    const { rows: [copy] } = await client.query(
      `INSERT INTO policies (name, created_by, ${columns.join(', ')})
       SELECT name || ' (copy)', $2, ${columns.join(', ')} FROM policies WHERE id = $1 RETURNING *`, [src.id, req.user?.id || null]);
    await client.query(
      `INSERT INTO policy_domain_rules (policy_id, domain, rule_type)
       SELECT $1, domain, rule_type FROM policy_domain_rules WHERE policy_id = $2`,
      [copy.id, req.params.id]
    );
    await client.query(
      `INSERT INTO policy_blocklists (policy_id, source_id)
       SELECT $1, source_id FROM policy_blocklists WHERE policy_id = $2`,
      [copy.id, req.params.id]
    );
    await client.query(
      `INSERT INTO policy_category_rules (policy_id, category_id, action)
       SELECT $1, category_id, action FROM policy_category_rules WHERE policy_id = $2`,
      [copy.id, req.params.id]
    );
    await client.query(
      `INSERT INTO policy_url_rules (policy_id, pattern, rule_type, source, added_by)
       SELECT $1, pattern, rule_type, source, added_by FROM policy_url_rules WHERE policy_id = $2`,
      [copy.id, req.params.id]
    );
    await client.query(
      `INSERT INTO youtube_video_rules (policy_id, video_id, action, title, channel_title, thumbnail_url, category_id, category_name, added_by)
       SELECT $1, video_id, action, title, channel_title, thumbnail_url, category_id, category_name, added_by FROM youtube_video_rules WHERE policy_id = $2`,
      [copy.id, req.params.id]
    );
    return copy;
  });

  if (!result) return res.status(404).json({ error: 'Policy not found' });
  res.status(201).json(result);
});

// ---------------------------------------------------------------------------
// Domain rules
// ---------------------------------------------------------------------------

router.get('/:id/rules', async (req, res) => {
  const { rows } = await query(
    'SELECT * FROM policy_domain_rules WHERE policy_id = $1 ORDER BY rule_type, domain',
    [req.params.id]
  );
  res.json(rows);
});

router.post('/:id/rules', async (req, res) => {
  const { domain, rule_type } = req.body;
  if (!domain) return res.status(400).json({ error: 'domain required' });
  if (!['allow','deny'].includes(rule_type)) {
    return res.status(400).json({ error: 'rule_type must be allow or deny' });
  }
  // Domain rules are matched by exact-match or subdomain-suffix only (DNS has
  // no concept of "contains") — collapse any *.domain.com / domain.com* style
  // wildcard input to the bare domain that match actually understands, same
  // as the GoGuardian import path. A pattern that can't collapse (has a path,
  // or a wildcard in the middle) would silently never match anything if saved
  // here, so reject it and point at URL-Path Rules instead.
  const classified = classifyUrl(domain);
  if (classified.kind === 'invalid') {
    return res.status(400).json({ error: classified.reason });
  }
  if (classified.kind === 'skip' && classified.reason === 'ip-address') {
    return res.status(400).json({
      error: `"${domain}" is an IP address, not a domain — DNS filtering only matches domain names. Use the "Block direct-IP browsing" option in Safety Options instead.`,
    });
  }
  if (classified.kind !== 'domain') {
    return res.status(400).json({
      error: `"${domain}" isn't a plain domain DNS filtering can match. For a URL path or wildcard like that, add it under URL-Path Rules instead (extension-only).`,
    });
  }
  const clean = classified.value;
  const { rows: [rule] } = await query(
    `INSERT INTO policy_domain_rules (policy_id, domain, rule_type, added_by)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (policy_id, domain) DO UPDATE SET rule_type = EXCLUDED.rule_type
     RETURNING *`,
    [req.params.id, clean, rule_type, req.user?.id || null]
  );
  await invalidateAllPolicies();
  res.status(201).json(rule);
});

router.delete('/:id/rules/:ruleId', async (req, res) => {
  const { rows: [rule] } = await query(
    'DELETE FROM policy_domain_rules WHERE id = $1 AND policy_id = $2 RETURNING id',
    [req.params.ruleId, req.params.id]
  );
  if (!rule) return res.status(404).json({ error: 'Rule not found' });
  await invalidateAllPolicies();
  res.json({ deleted: rule.id });
});

// POST /api/v1/policies/:id/rules/import  — body: [{domain, rule_type}, ...]
router.post('/:id/rules/import', async (req, res) => {
  const rows = Array.isArray(req.body) ? req.body : req.body.rows;
  if (!Array.isArray(rows) || rows.length === 0) {
    return res.status(400).json({ error: 'Provide an array of {domain, rule_type} objects' });
  }

  let imported = 0, skipped = 0;
  for (const row of rows) {
    const rawDomain = (row.domain || '').trim();
    const rule_type = (row.rule_type || row.action || '').toLowerCase();
    if (!rawDomain || !['allow','deny'].includes(rule_type)) { skipped++; continue; }
    // Same classifier as the manual single-add path and the GoGuardian
    // import — this bulk-CSV path used to insert whatever string was in the
    // "domain" column with zero validation.
    const classified = classifyUrl(rawDomain);
    if (classified.kind !== 'domain') { skipped++; continue; }
    await query(
      `INSERT INTO policy_domain_rules (policy_id, domain, rule_type, added_by)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (policy_id, domain) DO UPDATE SET rule_type = EXCLUDED.rule_type`,
      [req.params.id, classified.value, rule_type, req.user?.id || null]
    ).catch(() => { skipped++; return null; });
    imported++;
  }
  await invalidateAllPolicies();
  res.json({ imported, skipped });
});

// GET /api/v1/policies/:id/rules/export  — returns CSV
router.get('/:id/rules/export', async (req, res) => {
  const { rows: [policy] } = await query('SELECT name FROM policies WHERE id = $1', [req.params.id]);
  if (!policy) return res.status(404).json({ error: 'Policy not found' });

  const { rows } = await query(
    'SELECT domain, rule_type FROM policy_domain_rules WHERE policy_id = $1 ORDER BY rule_type, domain',
    [req.params.id]
  );

  const csv = ['domain,rule_type', ...rows.map(r => `${r.domain},${r.rule_type}`)].join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${policy.name.replace(/[^a-z0-9]/gi,'_')}_rules.csv"`);
  res.send(csv);
});

// ---------------------------------------------------------------------------
// URL-path rules — extension-only (DNS can't see a path, only a domain).
// Stored ready-to-use as chrome.declarativeNetRequest urlFilter patterns.
// ---------------------------------------------------------------------------

router.get('/:id/url-rules', async (req, res) => {
  const { rows } = await query(
    'SELECT * FROM policy_url_rules WHERE policy_id = $1 ORDER BY rule_type, pattern',
    [req.params.id]
  );
  res.json(rows);
});

router.post('/:id/url-rules', async (req, res) => {
  const { pattern, rule_type } = req.body;
  if (!pattern) return res.status(400).json({ error: 'pattern required' });
  if (!['allow','deny'].includes(rule_type)) {
    return res.status(400).json({ error: 'rule_type must be allow or deny' });
  }
  const clean = pattern.trim().toLowerCase();
  // This becomes a chrome.declarativeNetRequest urlFilter pattern verbatim —
  // an invalid one doesn't just fail to match, it makes the extension's
  // updateDynamicRules() throw on every device under this policy. Reject it
  // here rather than finding out live. '*' (and DNR's '^'/'|') are allowed —
  // they're not "exceptions", they're the whole point of a pattern.
  if (!isValidUrlPattern(clean)) {
    return res.status(400).json({
      error: `"${pattern.trim()}" isn't a valid URL pattern. Use letters, numbers, and standard URL characters — "*" works as a wildcard for any part of it.`,
    });
  }
  const { rows: [rule] } = await query(
    `INSERT INTO policy_url_rules (policy_id, pattern, rule_type, added_by)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (policy_id, pattern) DO UPDATE SET rule_type = EXCLUDED.rule_type
     RETURNING *`,
    [req.params.id, clean, rule_type, req.user?.id || null]
  );
  await invalidateAllPolicies();
  res.status(201).json(rule);
});

router.delete('/:id/url-rules/:ruleId', async (req, res) => {
  const { rows: [rule] } = await query(
    'DELETE FROM policy_url_rules WHERE id = $1 AND policy_id = $2 RETURNING id',
    [req.params.ruleId, req.params.id]
  );
  if (!rule) return res.status(404).json({ error: 'Rule not found' });
  await invalidateAllPolicies();
  res.json({ deleted: rule.id });
});

// ---------------------------------------------------------------------------
// POST /api/v1/policies/:id/import-goguardian
// Upload a GoGuardian filter-policy CSV export ("action,url,blocks...").
// Domain-only rows go to policy_domain_rules (DNS + extension); rows with a
// URL path or an un-collapsible wildcard go to policy_url_rules (extension
// only, since DNS never sees a path). preview=1 classifies without writing,
// for the frontend's review-before-import step.
// ---------------------------------------------------------------------------
router.post('/:id/import-goguardian', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  let rows;
  try {
    rows = parseCsv(req.file.buffer.toString('utf8'));
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const { domainRules, urlRules, skipped } = classifyRows(rows);

  if (req.query.preview === '1') {
    return res.json({
      totalRows: rows.length,
      domainRules, urlRules, skipped,
    });
  }

  let domainImported = 0, urlImported = 0;
  for (const { domain, rule_type } of domainRules) {
    await query(
      `INSERT INTO policy_domain_rules (policy_id, domain, rule_type, added_by)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (policy_id, domain) DO UPDATE SET rule_type = EXCLUDED.rule_type`,
      [req.params.id, domain, rule_type, req.user?.id || null]
    );
    domainImported++;
  }
  for (const { pattern, rule_type } of urlRules) {
    await query(
      `INSERT INTO policy_url_rules (policy_id, pattern, rule_type, added_by, source)
       VALUES ($1,$2,$3,$4,'goguardian_import')
       ON CONFLICT (policy_id, pattern) DO UPDATE SET rule_type = EXCLUDED.rule_type`,
      [req.params.id, pattern, rule_type, req.user?.id || null]
    );
    urlImported++;
  }

  await invalidateAllPolicies();
  res.json({ domainImported, urlImported, skipped: skipped.length });
});

// ---------------------------------------------------------------------------
// Blocklist attachment
// ---------------------------------------------------------------------------

router.post('/:id/blocklists', async (req, res) => {
  const { source_id } = req.body;
  if (!source_id) return res.status(400).json({ error: 'source_id required' });
  await query(
    'INSERT INTO policy_blocklists (policy_id, source_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
    [req.params.id, source_id]
  );
  await invalidateAllPolicies();
  res.status(201).json({ policy_id: req.params.id, source_id });
});

router.delete('/:id/blocklists/:sourceId', async (req, res) => {
  await query(
    'DELETE FROM policy_blocklists WHERE policy_id = $1 AND source_id = $2',
    [req.params.id, req.params.sourceId]
  );
  await invalidateAllPolicies();
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// YouTube video rules
// ---------------------------------------------------------------------------

// POST /api/v1/policies/:id/youtube-videos
router.post('/:id/youtube-videos', async (req, res) => {
  const { video_id, action, title, channel_title, thumbnail_url, category_id, category_name } = req.body;
  if (!video_id) return res.status(400).json({ error: 'video_id required' });
  if (!['allow', 'block'].includes(action)) return res.status(400).json({ error: 'action must be allow or block' });

  const clean = video_id.trim();
  const { rows: [rule] } = await query(
    `INSERT INTO youtube_video_rules
       (policy_id, video_id, action, title, channel_title, thumbnail_url, category_id, category_name, added_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (policy_id, video_id) DO UPDATE
       SET action=EXCLUDED.action, title=EXCLUDED.title, channel_title=EXCLUDED.channel_title,
           thumbnail_url=EXCLUDED.thumbnail_url, category_id=EXCLUDED.category_id,
           category_name=EXCLUDED.category_name
     RETURNING *`,
    [req.params.id, clean, action, title||null, channel_title||null, thumbnail_url||null,
     category_id||null, category_name||null, req.user?.id||null]
  );
  await invalidateAllPolicies();
  res.status(201).json(rule);
});

// DELETE /api/v1/policies/:id/youtube-videos/:videoId
router.delete('/:id/youtube-videos/:videoId', async (req, res) => {
  const { rows: [rule] } = await query(
    'DELETE FROM youtube_video_rules WHERE policy_id=$1 AND video_id=$2 RETURNING *',
    [req.params.id, req.params.videoId]
  );
  if (!rule) return res.status(404).json({ error: 'Rule not found' });
  await invalidateAllPolicies();
  res.json({ deleted: rule });
});

// ---------------------------------------------------------------------------
// Assignments
// ---------------------------------------------------------------------------

router.post('/:id/assignments', async (req, res) => {
  const { target_type, target_id, target_ou, target_subnet, priority = 0, location = 'any' } = req.body;
  const validTypes = ['student', 'group', 'ou', 'subnet'];
  if (!validTypes.includes(target_type)) {
    return res.status(400).json({ error: `target_type must be one of: ${validTypes.join(', ')}` });
  }
  if (!['any', 'on_campus', 'off_campus'].includes(location)) {
    return res.status(400).json({ error: 'location must be one of: any, on_campus, off_campus' });
  }
  if (target_type === 'student' && !target_id) return res.status(400).json({ error: 'target_id required for student' });
  if (target_type === 'group'   && !target_id) return res.status(400).json({ error: 'target_id required for group' });
  if (target_type === 'ou'      && !target_ou) return res.status(400).json({ error: 'target_ou required for OU assignment' });
  if (target_type === 'subnet'  && !target_subnet) return res.status(400).json({ error: 'target_subnet (CIDR) required' });

  const { rows: [owner] } = await query('SELECT for_staff FROM policies WHERE id = $1', [req.params.id]);
  if (!owner) return res.status(404).json({ error: 'Policy not found' });
  if (owner.for_staff && target_type !== 'ou') return res.status(400).json({ error: STAFF_ONLY_OU });
  const kind = owner.for_staff ? 'staff_ou' : target_type;

  const cleanOu     = target_ou?.trim() || null;
  const cleanSubnet = target_subnet?.trim() || null;

  // student/group and ou targets each have their own per-location uniqueness
  // constraint — assigning a new policy for a target+location that already
  // has one replaces it (rather than erroring), since that's the obvious
  // intent of e.g. changing an OU's on-campus policy.
  let conflictClause = '';
  if (target_type === 'student' || target_type === 'group') {
    conflictClause = 'ON CONFLICT (target_type, target_id, location) DO UPDATE SET policy_id = EXCLUDED.policy_id, priority = EXCLUDED.priority, assigned_by = EXCLUDED.assigned_by, assigned_at = NOW()';
  } else if (target_type === 'ou') {
    conflictClause = 'ON CONFLICT (target_type, target_ou, location) DO UPDATE SET policy_id = EXCLUDED.policy_id, priority = EXCLUDED.priority, assigned_by = EXCLUDED.assigned_by, assigned_at = NOW()';
  }

  const { rows: [assignment] } = await query(
    `INSERT INTO policy_assignments
       (policy_id, target_type, target_id, target_ou, target_subnet, priority, assigned_by, location)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ${conflictClause}
     RETURNING *`,
    [req.params.id, kind, target_id || null, cleanOu, cleanSubnet, priority, req.user?.id || null, location]
  );
  await invalidateAllPolicies();
  res.status(201).json(assignment);
});

router.delete('/:id/assignments/:assignmentId', async (req, res) => {
  const { rows: [assignment] } = await query(
    'DELETE FROM policy_assignments WHERE id = $1 AND policy_id = $2 RETURNING *',
    [req.params.assignmentId, req.params.id]
  );
  if (!assignment) return res.status(404).json({ error: 'Assignment not found' });
  await invalidateAllPolicies();
  res.json({ deleted: assignment });
});


module.exports = router;
