const redis      = require('../redis');
const events     = require('../events');
const { query }  = require('../db');
const { ouWithin } = require('./ouMatch');
const { manualBlockedSites } = require('./manualSites');
const { accountDomainsFor } = require('./googleAccounts');
const { blockedSites } = require('./blockedSites');
const { openFor, openForPolicy, CLOSEST_POLICY } = require('./siteAccess');
const { getCategoryForDomain, isBlocklisted } = require('./categoryLookup');
const policyLevels = require('./policyLevels');
const { openIn: pulseIn } = require('./classpulseClass');
const { HOSTS: VIDEO_HOSTS } = require('./classpulseVideo');
const { siteRule, districtBlock } = require('./siteRules');

const POLICY_TTL = 60; // seconds
const GOOGLE_SIGN_IN = ['accounts.google.com', 'oauth2.googleapis.com'];

// ---------------------------------------------------------------------------
// Cache helpers
// ---------------------------------------------------------------------------

function policyKey(studentId, location) {
  return `student:policy:${studentId}:${location}`;
}

const LOCATIONS = ['any', 'on_campus', 'off_campus'];

// Policies being worked out now. A page that opens asks DNS for dozens of names at
// once, and all of them wait for one answer instead of asking the database each.
// After a change, an answer that was already on its way isn't shared or kept.
const working = new Map(); // key -> promise
const stopSharing = studentId => policyKeys(studentId).forEach(key => working.delete(key));

const policyKeys = studentId => LOCATIONS.map(l => policyKey(studentId, l));

async function invalidatePolicy(studentId) {
  stopSharing(studentId);
  await redis.del(...policyKeys(studentId));
}

const forget = ids => {
  ids.forEach(stopSharing);
  const pipeline = redis.pipeline();
  for (const id of ids) pipeline.del(...policyKeys(id));
  return pipeline.exec();
};

// After a change that can reach anyone. Working out a policy takes a few
// database queries, so signed-in students get theirs a few at a time, as they're
// told about it (sockets/index.js). DNS and everyone else get it at once.
let signedIn = () => [];
const setSignedIn = (fn) => { signedIn = fn; };
async function invalidateAllPolicies() {
  policyLevels.forget();
  await redis.del(NETWORK_POLICY_KEY, DEFAULT_PASSTHROUGH_KEY, 'classguard:dns:network-policy', 'classguard:dns:subnet-policies', 'classguard:district-allow-list');
  const online = new Set(signedIn());
  const { rows } = await query(`SELECT id FROM users WHERE role = 'student' AND is_active`);
  await forget(rows.map(r => r.id).filter(id => !online.has(id)));
  events.emit('policies:changed');
}

async function invalidatePoliciesForClass(classId) {
  const { rows } = await query(
    'SELECT student_id FROM class_members WHERE class_id = $1',
    [classId]
  );
  if (rows.length === 0) return [];
  const pipeline = redis.pipeline();
  for (const { student_id } of rows) {
    stopSharing(student_id);
    for (const l of LOCATIONS) pipeline.del(policyKey(student_id, l));
  }
  await pipeline.exec();
  return rows.map(r => r.student_id);
}

// Active lesson session for a student, if any — shared by resolvePolicy(),
// explainPolicyChain() (which used to each inline this same join), and
// routes/extension.js's /tab-event (to tag browser_history with the session
// it happened in).
async function getActiveLessonSessionId(studentId) {
  const { rows } = await query(
    `SELECT ls.id FROM lesson_sessions ls
     JOIN class_members cm ON cm.class_id = ls.class_id
     WHERE cm.student_id = $1 AND ls.is_active = true
     ORDER BY ls.started_at DESC LIMIT 1`,
    [studentId]
  );
  return rows[0]?.id || null;
}

// ---------------------------------------------------------------------------
// Core resolver — full precedence chain
// location: 'on_campus' | 'off_campus' | 'any' (default) — determined by the
// caller from the student's current source IP. A location-specific
// assignment at a given precedence level (student/group/OU) wins over an
// 'any' assignment at that same level; 'any' is the fallback when no
// location-specific assignment exists for that target.
// ---------------------------------------------------------------------------

async function resolvePolicy(studentId, location = 'any') {
  if (!LOCATIONS.includes(location)) location = 'any';
  if (!studentId) return await defaultPassthrough();

  const key = policyKey(studentId, location);
  const cached = await redis.get(key);
  if (cached) {
    try { return JSON.parse(cached); } catch {}
  }
  if (!working.has(key)) {
    const work = workOutPolicy(studentId, location, () => working.get(key) === work)
      .finally(() => { if (working.get(key) === work) working.delete(key); });
    working.set(key, work);
  }
  // Each caller gets a copy, as from the cache.
  return globalThis.structuredClone(await working.get(key));
}

// The policy closest to a student, which replaces all others.
async function closestPolicy(studentId, location) {
  let policy = null;
  // 1. Student-level policy assignment — a location-specific assignment
  // beats an 'any' assignment for the same student.
  const { rows: studentRows } = await query(
    `SELECT p.* FROM policies p
     JOIN policy_assignments pa ON pa.policy_id = p.id
     WHERE pa.target_type = 'student'
       AND pa.target_id   = $1
       AND pa.location IN ($2, 'any')
     ORDER BY (pa.location = $2) DESC, pa.priority DESC
     LIMIT 1`,
    [studentId, location]
  );
  if (studentRows[0]) policy = studentRows[0];

  // 2. Group-level policy (highest-priority group wins; location-specific
  // beats 'any' within the same group)
  if (!policy) {
    const { rows: groupRows } = await query(
      `SELECT p.*, pa.priority FROM policies p
       JOIN policy_assignments pa ON pa.policy_id = p.id
       JOIN group_members gm     ON gm.group_id   = pa.target_id
       WHERE pa.target_type = 'group'
         AND gm.user_id     = $1
         AND pa.location IN ($2, 'any')
       ORDER BY (pa.location = $2) DESC, pa.priority DESC
       LIMIT 1`,
      [studentId, location]
    );
    if (groupRows[0]) policy = groupRows[0];
  }

  // 3. OU-level policy (most-specific OU prefix wins first; among
  // assignments at that same OU, location-specific beats 'any')
  if (!policy) {
    const { rows: userRows } = await query(
      'SELECT google_ou FROM users WHERE id = $1',
      [studentId]
    );
    const ou = userRows[0]?.google_ou;
    if (ou) {
      const { rows: ouRows } = await query(
        `SELECT p.* FROM policies p
         JOIN policy_assignments pa ON pa.policy_id = p.id
         WHERE pa.target_type = 'ou'
           AND ${ouWithin('$1', 'pa.target_ou')}
           AND pa.location IN ($2, 'any')
         ORDER BY LENGTH(pa.target_ou) DESC, (pa.location = $2) DESC
         LIMIT 1`,
        [ou, location]
      );
      if (ouRows[0]) policy = ouRows[0];
    }
  }

  // 4. District-wide default policy
  if (!policy) {
    const { rows: settingRows } = await query(
      "SELECT value FROM settings WHERE key = 'default_policy_id'"
    );
    if (settingRows[0]?.value) {
      const { rows: defRows } = await query(
        'SELECT * FROM policies WHERE id = $1',
        [settingRows[0].value]
      );
      if (defRows[0]) policy = defRows[0];
    }
  }
  return policy;
}

async function workOutPolicy(studentId, location, isCurrent) {
  let mode   = null;
  let resolvedAllowDomains = [];
  let resolvedDenyDomains  = [];
  let lockdown = null;
  let penaltyAllowDomains = null;

  // 0. Active lockdown test session — outranks even a lesson, since a
  // teacher starting a test lock means business: it should pin the student
  // to the test page regardless of whatever domain whitelist the class's
  // lesson session has active.
  const { rows: lockdownRows } = await query(
    `SELECT id, target_url, ends_at FROM lockdown_sessions
     WHERE student_id = $1 AND status = 'active'
     LIMIT 1`,
    [studentId]
  );
  if (lockdownRows[0]) {
    mode = 'lockdown';
    lockdown = {
      sessionId: lockdownRows[0].id,
      targetUrl: lockdownRows[0].target_url,
      endsAt:    lockdownRows[0].ends_at,
    };
  }

  // 1. Active penalty box — outranks a class session: a restricted student
  // stays restricted even while one of their classes is in Focus mode
  // (whose allowed sites would otherwise open things back up). Only a
  // lockdown test outranks it. Its own allowed sites (approved "Allow site…"
  // requests) are the one exception to the block.
  if (!mode) {
    const { rows: pbRows } = await query(
      `SELECT id, allowed_domains FROM penalty_box
       WHERE student_id = $1
         AND released_at IS NULL
         AND (expires_at IS NULL OR expires_at > NOW())
       LIMIT 1`,
      [studentId]
    );
    if (pbRows[0]) {
      mode = 'penalty_box';
      penaltyAllowDomains  = pbRows[0].allowed_domains || [];
      resolvedAllowDomains = [...penaltyAllowDomains];
    }
  }

  // 2. Active lesson session (teacher override). A 'monitor' session
  // deliberately does NOT flip the mode: students keep their normal policy,
  // the session only exists for visibility. Its id is still carried on the
  // result (below) so DNS and browser history get tagged with the class
  // session either way.
  const { rows: lessonRows } = await query(
    'SELECT * FROM lesson_rules WHERE student_id = $1 ORDER BY started_at DESC LIMIT 1',
    [studentId]
  );

  // History tagging is independent of restriction mode — any active class
  // session covering this student tags their activity.
  const lessonSessionId = lessonRows[0]?.id || null;
  // Applied at the end, on top of what the school allows and blocks.
  let lesson = !mode && lessonRows[0] && lessonRows[0].restriction_mode !== 'monitor' ? lessonRows[0] : null;
  const pulse = !mode && lessonSessionId ? await pulseIn(lessonSessionId).catch(() => null) : null;
  // "Lesson and These Websites" takes the place of the class's filter until the lesson is over.
  if (pulse?.websites) lesson = { ...lessonRows[0], restriction_mode: 'focus', ...pulse.websites };

  // 3. The school's policies. When they inherit, every level counts
  // (policyLevels.js). Otherwise only the closest one does.
  const inherit = await policyLevels.isOn();
  const policy  = inherit
    ? await policyLevels.policyFor(await policyLevels.levelsOf(studentId, location))
    : await closestPolicy(studentId, location);
  const result = inherit
    // The Penalty Box and a locked test open only their own websites.
    ? { ...policy, mode: mode || policy.mode, resolvedAllowDomains: mode ? resolvedAllowDomains : policy.resolvedAllowDomains }
    : await buildResolvedPolicy(policy, mode, resolvedAllowDomains, resolvedDenyDomains);
  if (!inherit) await withChromeSites(result);
  await openAlways(result);
  // Sites opened by approving an unblock request. Listed separately too: DNS
  // follows the network policy, and only opens these for this person.
  let ttl = POLICY_TTL;
  if (result.mode === 'standard') {
    const open = await openFor(studentId, inherit ? policy.levels.map(l => l.id) : policy ? [policy.id] : []);
    if (open.length) {
      result.siteAccess = open;
      if (inherit) policyLevels.openSites(result, open.map(s => s.host));
      else result.resolvedAllowDomains = [...result.resolvedAllowDomains, ...open.map(s => s.host)];
      const firstEnd = Math.min(...open.map(s => (s.until ? +new Date(s.until) : Infinity)));
      ttl = Math.max(1, Math.min(ttl, Math.ceil((firstEnd - Date.now()) / 1000)));
    }
  }
  if (lesson) await applyLesson(result, lesson);
  if (lessonSessionId) {
    result.lessonSessionId = lessonSessionId;
    if (pulse) await applyPulse(result, pulse).catch(() => {});
  }
  if (policy?.limit_google_accounts) {
    const { rows } = await query('SELECT email FROM users WHERE id = $1', [studentId]);
    result.googleAccountDomains = accountDomainsFor(policy.google_account_domains, rows[0]?.email);
  }
  if (penaltyAllowDomains) {
    result.penaltyAllowDomains = penaltyAllowDomains;
  }
  if (lockdown) {
    result.lockdownSessionId = lockdown.sessionId;
    result.lockdownTargetUrl = lockdown.targetUrl;
    result.lockdownEndsAt    = lockdown.endsAt;
  }

  // Cache the resolved policy
  if (isCurrent()) await redis.set(policyKey(studentId, location), JSON.stringify(result), 'EX', ttl);

  return result;
}

// "Block by default" still opens what the school opens for everyone, and the
// pages that Google sign-in needs.
async function openAlways(result) {
  if (result.mode !== 'standard' || result.defaultAction !== 'block') return;
  const { rows } = await query('SELECT domain FROM allowlist_overrides');
  result.resolvedAllowDomains = [...new Set([...result.resolvedAllowDomains, ...GOOGLE_SIGN_IN, ...rows.map(r => r.domain)])];
}

// The staff policy of someone who isn't a student, or null without one. No lessons,
// Penalty Box or lockdown tests: those are for students. open: sites someone opened
// for this person.
async function resolveStaffPolicy(userId, location, open = []) {
  const levels = await policyLevels.staffLevelsOf(userId, location);
  if (!levels.length) return null;
  const inherit = await policyLevels.isOn();
  let result;
  if (inherit) result = await policyLevels.policyFor(levels);
  else {
    const { rows } = await query('SELECT * FROM policies WHERE id = $1', [levels.at(-1).policy_id]);
    result = await withChromeSites(await buildResolvedPolicy(rows[0]));
    const { rows: videos } = await query('SELECT video_id, action FROM youtube_video_rules WHERE policy_id = $1', [rows[0]?.id]);
    for (const [list, action] of [['youtubeAllowVideos', 'allow'], ['youtubeBlockVideos', 'block']]) result[list] = videos.filter(v => v.action === action).map(v => v.video_id);
  }
  await openAlways(result);
  if (open.length && inherit) policyLevels.openSites(result, open);
  else result.resolvedAllowDomains = [...new Set([...result.resolvedAllowDomains, ...open])];
  return { ...result, limit_google_accounts: false };
}

// Adds the sites that Chrome blocks by category. policyLevels.js does it for
// policies that inherit.
async function withChromeSites(policy) {
  if (policy.mode !== 'standard') return policy;
  // Never let this list stop a policy from loading.
  const [manual, checked] = await Promise.all(
    [manualBlockedSites, blockedSites].map(list => list(policy.blockedCategories).catch(() => [])));
  policy.resolvedDenyDomains = [...new Set([...policy.resolvedDenyDomains, ...manual, ...checked])];
  return policy;
}

const under = (host, list) => (list || []).some(d => host === d || host.endsWith(`.${d}`));

// Would this policy block a site if there were no class going on? For sites a
// teacher lists: the school's blocks always win. Anything that can't be
// checked counts as blocked, as it does in the DNS filter.
async function schoolBlocks(host, policy) {
  if (policy.mode === 'open') return false;
  const rule = siteRule(host, policy);
  if (rule === 'allow') return !!await districtBlock(host, policy, { isBlocklisted, category: getCategoryForDomain });
  if (policy.defaultAction === 'block' || rule === 'deny') return true;
  const { rows } = policy.closest ? { rows: [] } : await query( // part of the District policy when policies inherit
    "SELECT 1 FROM allowlist_overrides WHERE $1 = domain OR $1 LIKE '%.' || domain LIMIT 1", [host]);
  if (rows[0]) return false;
  const category = await getCategoryForDomain(host);
  return (!!category && policy.blockedCategories.includes(category)) || await isBlocklisted(host, policy.blocklistIds);
}

// Which of these sites the policy blocks.
async function blockedBySchool(hosts, policy) {
  const answers = await Promise.all(hosts.map(h => schoolBlocks(h, policy).catch(() => true)));
  return hosts.filter((_, i) => answers[i]);
}

// A ClassPulse lesson that runs in this class opens first, and ClassGuard's own
// pages get through whatever the class allows or blocks.
async function applyPulse(policy, open) {
  policy.lessonOpenUrls = [open.url, ...(policy.lessonOpenUrls || [])];
  // Its videos play in the lesson, whatever the class opens or blocks, unless the
  // school blocks them. Only inside ClassGuard's page: see pulseVideoRules() in
  // chrome-extension/src/lib/rules.js.
  const plain = policy.mode === 'lesson' ? { ...policy, mode: policy.schoolOpen ? 'open' : 'standard', resolvedAllowDomains: policy.schoolAllowDomains || [] } : policy;
  for (const kind of new Set(open.videos.map(v => v.kind))) {
    if (!(await blockedBySchool(VIDEO_HOSTS[kind], plain)).length) policy.pulseVideos = [...(policy.pulseVideos || []), ...open.videos.filter(v => v.kind === kind)];
  }
  const list = policy.mode === 'lesson' ? 'resolvedAllowDomains' : 'lessonAllowDomains';
  policy[list] = [...new Set([...(policy[list] || []), ...open.hosts])];
}

// What a teacher set for the class that is going on, on top of the student's
// own policy.
//   block: the policy stays as it is, and more is blocked, apart from sites the
//          teacher let through (lessonAllowDomains).
//   focus: only the teacher's sites open, and of those only what the school
//          doesn't block. Google sign-in stays open, and what the District Allow
//          List marks with "Stays Open in Lessons", but not what policies allow.
async function applyLesson(policy, lesson) {
  if (lesson.max_tabs) policy.lessonMaxTabs = lesson.max_tabs;
  if (lesson.open_urls.length) policy.lessonOpenUrls = lesson.open_urls;
  if (lesson.restriction_mode === 'block') {
    policy.lessonDenyDomains = lesson.blocked_domains;
    policy.lessonBlockedCategories = lesson.blocked_categories;
    policy.lessonAllowDomains = lesson.allowed_domains;
    return;
  }
  const listed  = lesson.allowed_domains;
  const [blocked, { rows }] = await Promise.all([blockedBySchool(listed, policy), query('SELECT domain FROM allowlist_overrides WHERE in_lessons')]);
  const always = [...GOOGLE_SIGN_IN, ...rows.map(r => r.domain)];
  // What the policy itself allows, or an unblock request opened, only opens here
  // if the class does. It then wins over the policy's own blocks, as usual.
  const inClass = [...listed, ...always];
  const allowed = policy.resolvedAllowDomains;
  const both = [...allowed.filter(h => under(h, inClass)), ...inClass.filter(h => under(h, allowed))]
    .filter(h => siteRule(h, policy) === 'allow');
  if (policy.mode === 'open') Object.assign(policy, { schoolOpen: true, resolvedDenyDomains: [], resolvedUrlRules: [], blockedCategories: [] });
  policy.mode = 'lesson';
  policy.lessonAllowDomains   = listed.filter(h => !blocked.includes(h));
  policy.lessonSchoolBlocked  = blocked;
  policy.schoolAllowDomains   = [...new Set(both)];
  policy.resolvedAllowDomains = [...new Set([...policy.lessonAllowDomains, ...always, ...both])];
}

// ---------------------------------------------------------------------------
// Shared resolution builder — turns a base `policies` row into the full
// resolved shape (domain rules, blocklists, category rules merged with the
// district-wide always-blocked defaults). Used by both the per-student OU
// chain above and the network-wide DNS floor below.
// ---------------------------------------------------------------------------
async function buildResolvedPolicy(policy, mode = null, baseAllowDomains = [], baseDenyDomains = []) {
  let resolvedAllowDomains = [...baseAllowDomains];
  let resolvedDenyDomains  = [...baseDenyDomains];

  if (policy) {
    const { rows: ruleRows } = await query(
      'SELECT domain, rule_type FROM policy_domain_rules WHERE policy_id = $1',
      [policy.id]
    );
    resolvedAllowDomains = [
      ...resolvedAllowDomains,
      ...ruleRows.filter(r => r.rule_type === 'allow').map(r => r.domain),
    ];
    resolvedDenyDomains = [
      ...resolvedDenyDomains,
      ...ruleRows.filter(r => r.rule_type === 'deny').map(r => r.domain),
    ];
  }

  // --- Active blocklist IDs for this policy ---
  let activeBloclistIds = [];
  if (policy) {
    const { rows: blRows } = await query(
      'SELECT source_id FROM policy_blocklists WHERE policy_id = $1',
      [policy.id]
    );
    activeBloclistIds = blRows.map(r => r.source_id);
  }

  // --- Category rules: default blocks + per-policy overrides ---
  // Categories with is_blocked_default=true are always blocked for all students;
  // a policy can add extra category blocks or lift a default block with an 'allow' rule.
  const { rows: defaultBlockRows } = await query(
    `SELECT slug FROM website_categories WHERE is_blocked_default = true`
  );
  const defaultBlockedSlugs = defaultBlockRows.map(r => r.slug);

  let policyBlockedCategories = [];
  let allowedCategories = [];
  if (policy) {
    const { rows: catRows } = await query(
      `SELECT wc.slug, pcr.action
       FROM policy_category_rules pcr
       JOIN website_categories wc ON wc.id = pcr.category_id
       WHERE pcr.policy_id = $1`,
      [policy.id]
    );
    policyBlockedCategories = catRows.filter(r => r.action === 'block').map(r => r.slug);
    allowedCategories       = catRows.filter(r => r.action === 'allow').map(r => r.slug);
  }

  // Merge and subtract explicit allows (policy can lift a default block if needed)
  const blockedCategories = [
    ...new Set([...defaultBlockedSlugs, ...policyBlockedCategories]),
  ].filter(s => !allowedCategories.includes(s));

  // URL-path rules — extension-only, DNS never sees a path so it ignores this.
  let resolvedUrlRules = [];
  if (policy) {
    const { rows } = await query(
      'SELECT pattern, rule_type FROM policy_url_rules WHERE policy_id = $1',
      [policy.id]
    );
    resolvedUrlRules = rows;
  }

  return {
    ...(policy || {}),
    mode:                mode || policy?.mode || 'standard',
    resolvedAllowDomains,
    resolvedDenyDomains,
    resolvedUrlRules,
    activeBloclistIds,
    blockedCategories,
    allowedCategories,
    // 'allow' = current default-allow (block what's listed)
    // 'block' = allowlist-only (block everything except resolvedAllowDomains)
    defaultAction: policy?.default_action || 'allow',
  };
}

// The policy that reaches each student while policies don't inherit, at school and
// elsewhere: [{ student_id, place, policy_id }]
const closestPolicies = async () => (await query(CLOSEST_POLICY)).rows;

// How many students get each policy, by the same order as resolvePolicy().
// Lessons and restrictions of the moment don't count. A student with one policy
// at school and another at home counts for both. { [policyId]: number }
async function studentsPerPolicy() {
  if (await policyLevels.isOn()) {
    const { rows } = await query(`SELECT policy_id, COUNT(DISTINCT student_id)::int AS students FROM (${policyLevels.EVERYONE}) l GROUP BY 1`);
    return Object.fromEntries(rows.map(r => [r.policy_id, r.students]));
  }
  const { rows } = await query(`
    SELECT COALESCE(s.policy_id, g.policy_id, o.policy_id, d.id) AS policy_id, COUNT(DISTINCT u.id)::int AS students
    FROM users u CROSS JOIN (VALUES ('on_campus'), ('off_campus')) AS place(name)
    LEFT JOIN LATERAL (
      SELECT policy_id FROM policy_assignments
      WHERE target_type = 'student' AND target_id = u.id AND location IN (place.name, 'any')
      ORDER BY (location = place.name) DESC, priority DESC LIMIT 1) s ON true
    LEFT JOIN LATERAL (
      SELECT pa.policy_id FROM policy_assignments pa JOIN group_members gm ON gm.group_id = pa.target_id
      WHERE pa.target_type = 'group' AND gm.user_id = u.id AND pa.location IN (place.name, 'any')
      ORDER BY (pa.location = place.name) DESC, pa.priority DESC LIMIT 1) g ON true
    LEFT JOIN LATERAL (
      SELECT policy_id FROM policy_assignments
      WHERE target_type = 'ou' AND ${ouWithin('u.google_ou', 'target_ou')} AND location IN (place.name, 'any')
      ORDER BY LENGTH(target_ou) DESC, (location = place.name) DESC LIMIT 1) o ON true
    LEFT JOIN policies d ON d.id::text = (SELECT value FROM settings WHERE key = 'default_policy_id')
    WHERE u.role = 'student' AND u.is_active IS NOT FALSE
    GROUP BY 1`);
  return Object.fromEntries(rows.filter(r => r.policy_id).map(r => [r.policy_id, r.students]));
}

// The same for staff, by staff policies.
async function staffPerPolicy() {
  const [everyone, inherit] = await Promise.all([policyLevels.everyStaffLevels(), policyLevels.isOn()]);
  const people = {};
  for (const [key, levels] of everyone) for (const { policy_id: id } of inherit ? levels : levels.slice(-1)) (people[id] ||= new Set()).add(key.split(' ')[0]);
  return Object.fromEntries(Object.entries(people).map(([id, who]) => [id, who.size]));
}

// Cached so unidentified-device DNS lookups don't hit Postgres on every query
const DEFAULT_PASSTHROUGH_KEY = 'classguard:policy:default-passthrough';
const DEFAULT_PASSTHROUGH_TTL = 300; // 5 minutes

async function defaultPassthrough() {
  const cached = await redis.get(DEFAULT_PASSTHROUGH_KEY).catch(() => null);
  if (cached) { try { return JSON.parse(cached); } catch {} }

  const [result, inherit] = await Promise.all([buildResolvedPolicy(null), policyLevels.isOn()]);
  if (inherit) result.blocklistIds = []; // lists belong to policies then
  await redis.set(DEFAULT_PASSTHROUGH_KEY, JSON.stringify(result), 'EX', DEFAULT_PASSTHROUGH_TTL)
    .catch(() => {});
  return result;
}

// ---------------------------------------------------------------------------
// Explain the precedence chain for a student — same tiers resolvePolicy()
// walks (lesson > penalty_box > student > group > OU > district default),
// but returns every candidate it checked instead of short-circuiting at the
// first match. Display-only (the "why was this blocked" UI); never called
// from the hot DNS-query path, so it's fine that this duplicates
// resolvePolicy()'s queries rather than refactoring that latency-sensitive
// function to collect a trace it doesn't otherwise need.
// ---------------------------------------------------------------------------
async function explainPolicyChain(studentId, location = 'any') {
  if (!LOCATIONS.includes(location)) location = 'any';
  if (!studentId) return null;

  const { rows: lockdownRows } = await query(
    `SELECT id, target_url FROM lockdown_sessions WHERE student_id = $1 AND status = 'active' LIMIT 1`,
    [studentId]
  );
  // Unlike history tagging (getActiveLessonSessionId, any active session),
  // only a session with a filter takes part in the policy chain — a 'monitor'
  // session leaves the student's normal policy in effect.
  const { rows: focusLessonRows } = await query(
    `SELECT id FROM lesson_rules WHERE student_id = $1 AND restriction_mode != 'monitor'
     ORDER BY started_at DESC LIMIT 1`,
    [studentId]
  );
  const activeLessonSessionId = focusLessonRows[0]?.id || null;
  const { rows: pbRows } = await query(
    `SELECT id FROM penalty_box
     WHERE student_id = $1 AND released_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())
     LIMIT 1`,
    [studentId]
  );
  const { rows: studentRows } = await query(
    `SELECT p.id, p.name FROM policies p
     JOIN policy_assignments pa ON pa.policy_id = p.id
     WHERE pa.target_type = 'student' AND pa.target_id = $1 AND pa.location IN ($2, 'any')
     ORDER BY (pa.location = $2) DESC, pa.priority DESC LIMIT 1`,
    [studentId, location]
  );
  const { rows: groupRows } = await query(
    `SELECT p.id, p.name, g.name AS group_name FROM policies p
     JOIN policy_assignments pa ON pa.policy_id = p.id
     JOIN group_members gm     ON gm.group_id   = pa.target_id
     JOIN groups g             ON g.id          = pa.target_id
     WHERE pa.target_type = 'group' AND gm.user_id = $1 AND pa.location IN ($2, 'any')
     ORDER BY (pa.location = $2) DESC, pa.priority DESC LIMIT 1`,
    [studentId, location]
  );
  const { rows: userRows } = await query('SELECT google_ou FROM users WHERE id = $1', [studentId]);
  const ou = userRows[0]?.google_ou || null;
  let ouRow = null;
  if (ou) {
    const { rows: ouRows } = await query(
      `SELECT p.id, p.name, pa.target_ou FROM policies p
       JOIN policy_assignments pa ON pa.policy_id = p.id
       WHERE pa.target_type = 'ou' AND ${ouWithin('$1', 'pa.target_ou')} AND pa.location IN ($2, 'any')
       ORDER BY LENGTH(pa.target_ou) DESC, (pa.location = $2) DESC LIMIT 1`,
      [ou, location]
    );
    ouRow = ouRows[0] || null;
  }
  const { rows: settingRows } = await query("SELECT value FROM settings WHERE key = 'default_policy_id'");
  let defaultRow = null;
  if (settingRows[0]?.value) {
    const { rows: defRows } = await query('SELECT id, name FROM policies WHERE id = $1', [settingRows[0].value]);
    defaultRow = defRows[0] || null;
  }

  const inherit = await policyLevels.isOn();
  const levels = inherit ? (await policyLevels.policyFor(await policyLevels.levelsOf(studentId, location))).levels : [];
  const lockdownActive = !!lockdownRows[0];
  const penaltyActive = !lockdownActive && !!pbRows[0];
  const lessonActive = !lockdownActive && !penaltyActive && !!activeLessonSessionId;
  const studentTier = studentRows[0] || null;
  const groupTier   = !studentTier ? (groupRows[0] || null) : null;
  const ouTier       = !studentTier && !groupTier ? ouRow : null;
  const defaultTier  = !studentTier && !groupTier && !ouTier ? defaultRow : null;

  const resolvedTier =
    lockdownActive ? 'lockdown' :
    penaltyActive ? 'penalty_box' :
    lessonActive ? 'lesson' :
    studentTier ? 'student' :
    groupTier ? 'group' :
    ouTier ? 'ou' :
    defaultTier ? 'default' : 'none';

  return {
    resolved_tier: resolvedTier,
    // Every level counts, from the top down.
    ...(inherit && { inherited_levels: levels.map(({ kind, id, name, target }) => ({ kind, id, name, target })) }),
    tiers: [
      { tier: 'lockdown',    label: 'Lockdown Test',   active: lockdownActive, target_url: lockdownRows[0]?.target_url || null },
      { tier: 'penalty_box', label: 'Penalty Box',     active: penaltyActive },
      { tier: 'lesson',      label: 'Filter of the Current Class',  active: lessonActive },
      { tier: 'student',     label: 'Student Policy', policy: studentTier },
      { tier: 'group',       label: groupRows[0]?.group_name ? `Group Policy (${groupRows[0].group_name})` : 'Group Policy', policy: groupRows[0] || null },
      { tier: 'ou',          label: ou ? `OU Policy (${ou})` : 'OU Policy', policy: ouRow },
      { tier: 'default',     label: 'District Default Policy', policy: defaultRow },
    ],
    note: (resolvedTier === 'lockdown' || resolvedTier === 'lesson' || resolvedTier === 'penalty_box')
      ? null
      : resolvedTier === 'none'
        ? "This student has no policy, so only the rules of the school network apply."
        : 'On the school network, the rules for everyone decide. The policy of this student works in Chrome.',
  };
}

// ---------------------------------------------------------------------------
// Network-wide DNS floor — a single policy enforced for EVERY DNS query
// regardless of identity (students, staff, unidentified devices alike).
// Selected via the dns_network_policy_id setting; falls back to the bare
// default-blocked-categories passthrough if none is configured. This is
// deliberately NOT student/OU-aware — that finer per-OU layer is the
// extension's job (it can only add restrictions on top, never remove
// anything the floor blocks).
// ---------------------------------------------------------------------------
const NETWORK_POLICY_KEY = 'classguard:policy:network-floor';
const NETWORK_POLICY_TTL = 60;

// address: a device's, or a subnet. It only matters once policies inherit:
// subnets then add to the policy for all networks (policyLevels.js).
async function resolveNetworkPolicy(address = null) {
  if (address && await policyLevels.isOn()) return forNetwork(await policyLevels.networkLevels(String(address).replace(/^::ffff:/, '')));
  const cached = await redis.get(NETWORK_POLICY_KEY).catch(() => null);
  if (cached) { try { return JSON.parse(cached); } catch {} }

  let result;
  if (await policyLevels.isOn()) result = await forNetwork(await policyLevels.networkLevels());
  else {
    const { rows } = await query('SELECT * FROM policies WHERE is_network_policy = true LIMIT 1');
    result = await buildResolvedPolicy(rows[0] || null);
    // Opened for this policy or the whole district by approving an unblock request.
    result.siteAccess = await openForPolicy(rows[0]?.id);
  }
  await redis.set(NETWORK_POLICY_KEY, JSON.stringify(result), 'EX', NETWORK_POLICY_TTL)
    .catch(() => {});
  return result;
}

const forNetwork = async levels => ({
  ...await policyLevels.networkPolicyFor(levels), siteAccess: await openFor(null, levels.map(l => l.policy_id)),
});

// Each subnet with a policy, for the DNS filter: [{ subnet, policy }]
async function subnetPolicies() {
  if (await policyLevels.isOn()) {
    const all = (await policyLevels.everyNetwork()).filter(n => n.subnet);
    return Promise.all(all.map(async ({ subnet, levels }) => ({ subnet, policy: await forNetwork(levels) })));
  }
  const { rows } = await query(
    `SELECT DISTINCT a.target_subnet::text AS subnet, p.* FROM policy_assignments a JOIN policies p ON p.id = a.policy_id
     WHERE a.target_type = 'subnet' AND a.target_subnet IS NOT NULL ORDER BY subnet`);
  return Promise.all(rows.map(async ({ subnet, ...policy }) => ({ subnet, policy: { ...await buildResolvedPolicy(policy), siteAccess: await openForPolicy(policy.id) } })));
}

async function invalidateNetworkPolicy() {
  await redis.del(NETWORK_POLICY_KEY);
}

module.exports = {
  blockedBySchool,
  resolvePolicy, invalidatePolicy, invalidateAllPolicies, setSignedIn, forget, policyKeys, invalidatePoliciesForClass,
  resolveNetworkPolicy, subnetPolicies, invalidateNetworkPolicy,
  buildResolvedPolicy, withChromeSites, closestPolicies, explainPolicyChain, studentsPerPolicy, staffPerPolicy, resolveStaffPolicy, getActiveLessonSessionId,
};
