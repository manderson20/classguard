// Policies that inherit by level, like settings in Google Admin: District policy >
// Google OU, from the top down > groups > the student's own. Each level adds to
// or changes what the levels above it set, and the one closest to the student
// wins, except that nothing opens what the District policy blocks. The DNS filter
// has the same kind of levels: District policy > all school networks (the DNS
// Network Policy) > subnets, from the widest down. Policies >
// Inheritance switches it on. Until then the closest policy replaces the others
// (policyResolver.js).
const { query } = require('../db');
const { ouWithin } = require('./ouMatch');
const { siteRule, districtBlock, closest, under } = require('./siteRules');
const { getCategoryForDomain, isBlocklisted } = require('./categoryLookup');
const { manualBlockedSites } = require('./manualSites');
const { blockedSites } = require('./blockedSites');

const SETTING = 'policy_inheritance'; // 'on', 'off', or not there when it was never on

// Settings that inherit one by one. Each is a list of columns that go together.
// strict: how strict a value is, for two groups with the same priority.
const YOUTUBE = ['off', 'moderate', 'strict'];
const isTrue = v => (v ? 1 : 0);
const SETTINGS = {
  mode:               { columns: ['mode'],               label: 'Mode', strict: v => (v === 'open' ? 0 : 1) },
  default_action:     { columns: ['default_action'],     label: 'Block by Default', strict: v => (v === 'block' ? 1 : 0) },
  safe_search:        { columns: ['safe_search'],        label: 'Safe Search', strict: isTrue },
  youtube_restricted: { columns: ['youtube_restricted'], label: 'YouTube Restricted Mode', strict: v => YOUTUBE.indexOf(v) },
  youtube_categories: { columns: ['youtube_categories'], label: 'YouTube Categories', strict: v => (v?.mode && v.mode !== 'off' ? 1 : 0) },
  block_direct_ip:    { columns: ['block_direct_ip'],    label: 'Block Addresses Made of Numbers', strict: isTrue },
  block_ai_overviews: { columns: ['block_ai_overviews'], label: 'Block AI Overviews', strict: isTrue },
  block_ai_mode:      { columns: ['block_ai_mode'],      label: 'Block AI Mode', strict: isTrue },
  block_google_lens:  { columns: ['block_google_lens'],  label: 'Block Google Lens', strict: isTrue },
  google_accounts:    { columns: ['limit_google_accounts', 'google_account_domains'], label: 'Limit Google Accounts', strict: isTrue },
  managed_bookmarks:  { columns: ['allow_bookmarks'],    label: 'Google Managed Bookmarks', strict: v => (v ? 0 : 1) },
  block_page_message: { columns: ['block_page_message'], label: 'Block Page Message', strict: isTrue },
};

async function setting() {
  const { rows } = await query('SELECT value FROM settings WHERE key = $1', [SETTING]);
  return rows[0]?.value || null;
}
const isOn = async () => (await setting()) === 'on';

// Every level that applies to students, top down. place: 'on_campus',
// 'off_campus' or 'any'. At one level, a policy for that place comes after the
// one for everywhere, so it adds to it.
// → [{ student_id, place, kind, policy_id, target, tie, marks }]
// marks: the organizational unit whose Google bookmarks the student has.
// who: a condition on users u. Nothing in it may come from a person.
// staff: the staff policies instead of the students' ones.
const levelsSql = (who, places, staff = false) => `
  SELECT u.id AS student_id, l.place, x.kind, x.policy_id, x.target, x.tie, b.ou AS marks
  FROM users u CROSS JOIN (VALUES ${places.map(p => `('${p}')`).join(', ')}) AS l(place)
  CROSS JOIN LATERAL (
    SELECT 0 AS rank, 'district' AS kind, p.id AS policy_id, NULL AS target, 0 AS size, false AS here, NULL::int AS tie
    FROM policies p JOIN settings s ON s.key = 'default_policy_id' AND s.value = p.id::text
    UNION ALL
    SELECT 1, 'ou', pa.policy_id, pa.target_ou, LENGTH(rtrim(pa.target_ou, '/')), pa.location <> 'any', NULL
    FROM policy_assignments pa
    WHERE pa.target_type = '${staff ? 'staff_ou' : 'ou'}' AND ${ouWithin('u.google_ou', 'pa.target_ou')} AND pa.location IN (l.place, 'any')
    ${staff ? '' : `UNION ALL
    SELECT 2, 'group', pa.policy_id, g.name, COALESCE(pa.priority, 0), pa.location <> 'any', COALESCE(pa.priority, 0) * 2 + (pa.location <> 'any')::int
    FROM policy_assignments pa JOIN group_members gm ON gm.group_id = pa.target_id AND gm.user_id = u.id JOIN groups g ON g.id = pa.target_id
    WHERE pa.target_type = 'group' AND pa.location IN (l.place, 'any')
    UNION ALL
    SELECT 3, 'student', pa.policy_id, NULL, COALESCE(pa.priority, 0), pa.location <> 'any', NULL
    FROM policy_assignments pa
    WHERE pa.target_type = 'student' AND pa.target_id = u.id AND pa.location IN (l.place, 'any')`}
  ) x
  LEFT JOIN LATERAL (SELECT mb.ou FROM managed_bookmarks mb WHERE ${ouWithin('u.google_ou', 'mb.ou')} ORDER BY LENGTH(mb.ou) DESC LIMIT 1) b ON true
  WHERE ${who}
  ORDER BY u.id, l.place, x.rank, x.size, x.here, x.target, x.policy_id`;
const EVERYONE = levelsSql(`u.role = 'student' AND u.is_active IS NOT FALSE`, ['on_campus', 'off_campus']);
const EVERY_STAFF = levelsSql(`u.role <> 'student' AND u.is_active IS NOT FALSE`, ['on_campus', 'off_campus'], true);
const PLACES = ['any', 'on_campus', 'off_campus'];

async function levelsOf(studentId, place = 'any') {
  const { rows } = await query(levelsSql('u.id = $1', [PLACES.includes(place) ? place : 'any']), [studentId]);
  return withBookmarks(rows.map(({ kind, policy_id, target, tie, marks }) => ({ kind, policy_id, target, tie, marks })));
}

// The same for someone who isn't a student: District policy > the staff policies of
// their OUs. None when no staff policy reaches them: they aren't filtered then.
async function staffLevelsOf(userId, place = 'any') {
  const { rows } = await query(levelsSql('u.id = $1', [PLACES.includes(place) ? place : 'any'], true), [userId]);
  return rows.some(r => r.kind === 'ou') ? withBookmarks(rows.map(({ kind, policy_id, target, tie, marks }) => ({ kind, policy_id, target, tie, marks }))) : [];
}

// A student has the bookmarks of one organizational unit. They count right after
// the policies of that unit and the ones above it: the level there gets
// `bookmarks`, the name of the unit.
function withBookmarks(rows, ou = rows[0]?.marks) {
  const levels = rows.map(({ marks: _marks, ...level }) => level);
  if (!ou) return levels;
  const length = ou.replace(/\/+$/, '').length;
  const at = levels.findLastIndex(l => l.kind === 'district' || (l.kind === 'ou' && l.target.replace(/\/+$/, '').length <= length));
  if (at >= 0) levels[at] = { ...levels[at], bookmarks: ou };
  return levels;
}

// The levels of the DNS filter for a device's address or a subnet, or without one
// those of every school network.
async function networkLevels(address = null) {
  const { rows } = await query(`
    SELECT * FROM (
      SELECT 'district' AS kind, p.id AS policy_id, NULL AS target, NULL::int AS tie, 0 AS rank
      FROM policies p JOIN settings s ON s.key = 'default_policy_id' AND s.value = p.id::text
      UNION ALL
      SELECT 'network', id, NULL, NULL, 1 FROM policies
      WHERE is_network_policy AND id::text IS DISTINCT FROM (SELECT value FROM settings WHERE key = 'default_policy_id')
      UNION ALL
      SELECT 'subnet', policy_id, target_subnet::text, masklen(target_subnet), 2 FROM policy_assignments
      WHERE target_type = 'subnet' AND $1::inet <<= target_subnet
    ) l ORDER BY rank, tie, policy_id`, [address]);
  return rows.map(({ rank: _rank, ...level }) => level);
}
const assignedSubnets = async () => (await query(
  `SELECT DISTINCT target_subnet::text AS subnet FROM policy_assignments WHERE target_type = 'subnet' AND target_subnet IS NOT NULL ORDER BY 1`)).rows.map(r => r.subnet);
// Every set of levels the DNS filter uses: [{ subnet, levels }]
const everyNetwork = async () => Promise.all([null, ...await assignedSubnets()].map(async subnet => ({ subnet, levels: await networkLevels(subnet) })));

// The level closest to each student, or the only one while inheritance is off.
// → { [studentId]: { kind, id, name, target } }
async function nearest(studentIds) {
  if (!studentIds.length) return {};
  const { rows } = await query(levelsSql('u.id = ANY($1)', ['any']), [studentIds]);
  const last = new Map(rows.map(r => [r.student_id, r])); // rows come top down
  const { rows: names } = await query('SELECT id, name FROM policies WHERE id = ANY($1)', [[...new Set([...last.values()].map(r => r.policy_id))]]);
  const nameOf = new Map(names.map(p => [p.id, p.name]));
  return Object.fromEntries([...last].map(([student, { kind, policy_id: id, target }]) => [student, { kind, id, name: nameOf.get(id) ?? null, target }]));
}

// Everyone's levels at once: Map of 'studentId place' -> levels.
const everyonesLevels = () => levelsFrom(EVERYONE);
// Only staff that a staff policy reaches.
const everyStaffLevels = async () => new Map([...await levelsFrom(EVERY_STAFF)].filter(([, levels]) => levels.some(l => l.kind === 'ou')));
async function levelsFrom(sql) {
  const { rows } = await query(sql);
  const all = new Map();
  for (const { student_id, place, ...level } of rows) {
    const key = `${student_id} ${place}`;
    if (!all.has(key)) all.set(key, []);
    all.get(key).push(level);
  }
  for (const [key, levels] of all) all.set(key, withBookmarks(levels));
  return all;
}

// What merging needs: the policies with their rules, and the district-wide lists.
async function load(ids) {
  const wanted = [[...new Set(ids)]];
  const [policies, sites, pages, categories, lists, videos, always, global, bookmarks] = await Promise.all([
    query('SELECT * FROM policies WHERE id = ANY($1)', wanted),
    query('SELECT policy_id, domain, rule_type FROM policy_domain_rules WHERE policy_id = ANY($1)', wanted),
    query('SELECT policy_id, pattern, rule_type FROM policy_url_rules WHERE policy_id = ANY($1) ORDER BY created_at, id', wanted),
    query(`SELECT r.policy_id, c.slug, r.action FROM policy_category_rules r JOIN website_categories c ON c.id = r.category_id
           WHERE r.policy_id = ANY($1) AND r.action IN ('block', 'allow')`, wanted),
    query(`SELECT l.policy_id, l.source_id FROM policy_blocklists l JOIN blocklist_sources s ON s.id = l.source_id AND s.is_active
           WHERE l.policy_id = ANY($1)`, wanted),
    query('SELECT policy_id, video_id, action FROM youtube_video_rules WHERE policy_id = ANY($1)', wanted),
    query('SELECT slug FROM website_categories WHERE is_blocked_default'),
    query('SELECT domain FROM allowlist_overrides'),
    require('./bookmarks').opened(),
  ]);
  const byId = new Map(policies.rows.map(p => [p.id, { ...p, sites: new Map(), pages: new Map(), categories: new Map(), lists: [], videos: new Map() }]));
  for (const r of sites.rows) byId.get(r.policy_id).sites.set(r.domain.toLowerCase(), r.rule_type === 'allow');
  for (const r of pages.rows) byId.get(r.policy_id).pages.set(r.pattern, r.rule_type === 'allow');
  for (const r of categories.rows) byId.get(r.policy_id).categories.set(r.slug, r.action === 'allow');
  for (const r of lists.rows) byId.get(r.policy_id).lists.push(r.source_id);
  for (const r of videos.rows) byId.get(r.policy_id).videos.set(r.video_id, r.action === 'allow');
  return { policies: byId, always: always.rows.map(r => r.slug), global: global.rows.map(r => r.domain.toLowerCase()), bookmarks };
}

// Two groups with the same priority are one step: blocked wins, and the
// stricter setting.
function joined(step, kind) {
  const all = new Map();
  for (const level of step) {
    for (const [key, allow] of level.policy[kind]) if (!all.has(key) || !allow) all.set(key, { allow, by: level.at });
  }
  return all;
}
const sets = (policy, name) => !(policy.inherits || []).includes(name);

// The site a page address is on, or null if it doesn't name one.
const siteIn = pattern => pattern.toLowerCase().match(/^(?:\|\||\||)(?:[a-z*]+:\/\/)?(?:\*\.)?((?:[a-z0-9_-]+\.)+[a-z]{2,})(?=[/^:?*|]|$)/)?.[1] || null;

// Which page address wins where two match. Chrome goes by this number: rules.js
// multiplies its own by 100, so these stay above every website rule (12) and at
// or below an override code (16). The closest level wins, and an allowed address
// within a level. Where the district blocks pages of a site, that stays on top:
// its own exceptions above its blocks, and above those a lower level's block. If
// a closer level allows pages there too, no order fits all of them, and the
// district's exception then wins over that lower block.
function pagePriorities(pages) {
  const all = pages.map(([pattern, r]) => ({ ...r, host: siteIn(pattern) }));
  const sameSite = (a, b) => !a.host || !b.host || under(a.host, [b.host]) || under(b.host, [a.host]);
  const blocks = all.filter(r => r.final), allows = all.filter(r => r.allow && !r.district);
  return all.map((r) => {
    if (r.final) return 1500;
    if (blocks.some(b => sameSite(r, b))) {
      if (r.district) return 1501;
      if (!r.allow && !allows.some(a => a.step >= r.step && sameSite(r, a))) return 1502;
    }
    return Math.min(1300 + r.step * 2 + (r.allow ? 1 : 0), 1499);
  });
}

// The policy these levels give together, in the form buildResolvedPolicy()
// returns. from: which level (its place in the list) each part comes from.
function merge(levels, { policies, always, global, bookmarks = new Map() }) {
  const list = levels.map((level, at) => ({ ...level, at, policy: policies.get(level.policy_id) })).filter(l => l.policy);
  const district = list.find(l => l.kind === 'district');
  const steps = [];
  for (const level of list) {
    const last = steps.at(-1);
    if (level.tie !== null && level.tie !== undefined && last?.[0].tie === level.tie) last.push(level);
    else steps.push([level]);
  }

  const out = {};
  const sites = new Map(), pages = new Map(), categories = new Map(), blocklists = new Map(), videos = new Map();
  const from = { settings: {}, sites: {}, pages: {}, categories: {}, blocklists: {}, videos: {}, bookmarks: [] };
  // The level that decides a setting in one step, if any does.
  const setBy = (step, name) => step.filter(l => l.kind === 'district' || sets(l.policy, name))
    .sort((a, b) => SETTINGS[name].strict(b.policy[SETTINGS[name].columns[0]]) - SETTINGS[name].strict(a.policy[SETTINGS[name].columns[0]]))[0];
  // Bookmarks follow the switch as the last level leaves it.
  const marked = steps.map(step => setBy(step, 'managed_bookmarks')).findLast(Boolean);
  // What the District policy itself says. Its blocks are final.
  const own = district?.policy;
  const districtOpen = own?.mode === 'open';
  const districtSites = { closest: true, resolvedAllowDomains: [], resolvedDenyDomains: [] };
  if (own && !districtOpen) for (const [host, allow] of own.sites) districtSites[allow ? 'resolvedAllowDomains' : 'resolvedDenyDomains'].push(host);
  // The Global Allowlist counts as allowed by the District policy. No block of
  // the district's closes these sites, only a lower level's.
  districtSites.resolvedAllowDomains.push(...global.filter(host => !own?.sites.has(host)));
  const exceptions = new Set(districtSites.resolvedAllowDomains);
  const exceptionPage = pattern => !districtOpen && own?.pages.get(pattern) === true;
  const blockedByDistrict = host => siteRule(host, districtSites) === 'deny';
  const finalCategories = new Set(always.filter(slug => own?.categories.get(slug) !== true));
  if (own && !districtOpen) for (const [slug, allow] of own.categories) if (!allow) finalCategories.add(slug);

  for (const slug of finalCategories) categories.set(slug, { allow: false, by: district?.at ?? null, final: true });
  for (const host of global) if (!own?.sites.has(host)) sites.set(host, { allow: true, by: district?.at ?? null });

  // What they open beats blocks up to here, but no more exact rule.
  const addBookmarks = (step, at) => {
    const found = marked?.policy.allow_bookmarks && bookmarks.get(step.find(l => l.bookmarks)?.bookmarks);
    if (!found) return;
    const r = { allow: true, by: marked.at, step: at, bookmark: true };
    for (const host of found.sites) if (!sites.get(host)?.final && !sites.get(host)?.allow && !blockedByDistrict(host)) sites.set(host, { ...r, final: false });
    for (const pattern of found.pages) if (!pages.get(pattern)?.final && !pages.get(pattern)?.allow) pages.set(pattern, { ...r, district: false, final: false });
  };

  for (const [at, step] of steps.entries()) {
    const isDistrict = step[0].kind === 'district';
    for (const [name, { columns }] of Object.entries(SETTINGS)) {
      const level = setBy(step, name);
      if (!level) continue;
      for (const c of columns) out[c] = level.policy[c];
      from.settings[name] = level.at;
      if (name === 'mode' && out.mode === 'open') { // no filtering from here down, apart from the district's blocks
        out.default_action = 'allow';
        for (const map of [sites, pages, categories, blocklists]) {
          for (const [key, r] of map) {
            if (r.allow || r.final) continue;
            const excepted = (map === sites && exceptions.has(key)) || (map === pages && exceptionPage(key));
            if (excepted) map.set(key, { allow: true, by: district?.at ?? null, step: 0, district: true });
            else map.delete(key);
          }
        }
      }
    }
    // A level without filtering has no rules of its own.
    const ruling = step.filter(l => !(l.policy.mode === 'open' && (isDistrict || sets(l.policy, 'mode'))));
    if (!ruling.length) { out.default_action = 'allow'; addBookmarks(step, at); continue; }

    const rules = joined(ruling, 'sites');
    const named = [...rules.keys()];
    for (const [host, r] of sites) {
      const covering = !r.final && !rules.has(host) && closest(host, named);
      if (!covering) continue;
      // The district's own exceptions stay, or its block above them would close them.
      if (!exceptions.has(host)) sites.delete(host);
      else if (!isDistrict) sites.set(host, { ...rules.get(covering), final: false });
    }
    for (const [host, r] of rules) {
      const closed = blockedByDistrict(host);
      if (!isDistrict && closed && (r.allow || sites.get(host)?.final)) continue;
      sites.set(host, { ...r, final: isDistrict && !r.allow });
    }
    for (const [pattern, r] of joined(ruling, 'pages')) if (!pages.get(pattern)?.final) {
      pages.set(pattern, { ...r, step: at, district: isDistrict || (r.allow && exceptionPage(pattern)), final: isDistrict && !r.allow });
    }
    for (const [slug, r] of joined(ruling, 'categories')) if (!categories.get(slug)?.final) categories.set(slug, { ...r, final: isDistrict && !r.allow });
    for (const level of ruling) for (const id of level.policy.lists) if (!blocklists.has(id)) blocklists.set(id, { allow: false, by: level.at, final: isDistrict });
    for (const [id, r] of joined(step, 'videos')) if (!videos.get(id)?.final) videos.set(id, { ...r, final: isDistrict && !r.allow });
    addBookmarks(step, at);
  }
  for (const map of [sites, pages]) for (const [key, r] of map) if (r.bookmark) from.bookmarks.push(key);

  for (const [kind, map] of Object.entries({ sites, pages, categories, blocklists, videos })) for (const [key, r] of map) from[kind][key] = r.by;
  const pick = (map, test) => [...map].filter(([, r]) => test(r)).map(([key]) => key);
  const nearest = list.at(-1)?.policy;
  const open = out.mode === 'open' && (districtOpen || !own);
  const pageRules = [...pages].filter(([, r]) => r.allow || !open);
  const priorities = pagePriorities(pageRules);
  return {
    ...out,
    id: nearest?.id ?? null, name: nearest?.name ?? null,
    mode: open ? 'open' : 'standard',
    defaultAction: out.default_action || 'allow',
    closest: true,
    levels: list.map(l => ({ kind: l.kind, id: l.policy_id, name: l.policy.name, target: l.target ?? null, tie: l.tie ?? null, ...(l.bookmarks && { bookmarks: l.bookmarks }) })),
    resolvedAllowDomains: pick(sites, r => r.allow),
    resolvedDenyDomains: open ? [] : pick(sites, r => !r.allow),
    resolvedUrlRules: pageRules.map(([pattern, r], i) => ({
      pattern, rule_type: r.allow ? 'allow' : 'deny', priority: priorities[i], ...(r.district && { district: true }), ...(r.bookmark && { bookmark: true }),
    })),
    blockedCategories: open ? [] : pick(categories, r => !r.allow),
    allowedCategories: pick(categories, r => r.allow),
    blocklistIds: pick(blocklists, () => true),
    youtubeAllowVideos: pick(videos, r => r.allow),
    youtubeBlockVideos: pick(videos, r => !r.allow),
    // What a lower level's allow can't open. allow: the district's own exceptions.
    final: {
      categories: open ? [] : [...finalCategories], blocklists: pick(blocklists, r => r.final),
      deny: open ? [] : districtSites.resolvedDenyDomains,
      allow: [...exceptions],
    },
    from,
  };
}

const mergedFor = async levels => merge(levels, await load(levels.map(l => l.policy_id)));

const LOOKUP = { isBlocklisted, category: getCategoryForDomain };

// Adds the sites that Chrome blocks by category, and takes out what lower
// levels allow but the District policy's categories and blocklists close.
async function settle(merged, lookup = LOOKUP) {
  const { final } = merged;
  const sitesOf = async categories => (await Promise.all([manualBlockedSites, blockedSites].map(list => list(categories).catch(() => [])))).flat();
  const [always, others] = await Promise.all([sitesOf(final.categories), sitesOf(merged.blockedCategories.filter(c => !final.categories.includes(c)))]);
  // If it can't be checked now, the server checks it again as the site opens.
  const closed = host => districtBlock(host, merged, lookup).catch(() => null);
  const keep = async (list, hostOf) => {
    const answers = await Promise.all(list.map(item => hostOf(item) && closed(hostOf(item))));
    return list.filter((_, i) => !answers[i]);
  };
  // A bookmarked page that opens anyway needs no rule of its own.
  const stopped = async (host) => {
    if (merged.resolvedUrlRules.some(r => r.rule_type === 'deny' && (!siteIn(r.pattern) || under(host, [siteIn(r.pattern)])))) return true;
    const rule = siteRule(host, merged);
    if (rule) return rule === 'deny';
    if (merged.defaultAction === 'block' || under(host, others)) return true;
    return merged.blockedCategories.includes(await lookup.category(host)) || lookup.isBlocklisted(host, merged.blocklistIds);
  };
  const derived = [
    ...always.filter(h => siteRule(h, { closest: true, resolvedAllowDomains: final.allow, resolvedDenyDomains: final.deny }) !== 'allow'),
    ...others.filter(h => siteRule(h, merged) !== 'allow'),
  ];
  const [allow, wanted] = await Promise.all([
    keep(merged.resolvedAllowDomains, h => (final.allow.includes(h) ? null : h)),
    keep(merged.resolvedUrlRules, r => (r.rule_type === 'allow' && !r.district ? siteIn(r.pattern) : null)),
  ]);
  const needed = await Promise.all(wanted.map(r => !r.bookmark || stopped(siteIn(r.pattern)).catch(() => true)));
  const pages = wanted.filter((_, i) => needed[i]);
  return { ...merged, resolvedAllowDomains: allow, resolvedUrlRules: pages, resolvedDenyDomains: [...new Set([...merged.resolvedDenyDomains, ...derived])] };
}

// Students with the same levels share the work. After a change to any policy,
// forget() drops it (invalidateAllPolicies).
const KEEP_MS = 5000;
const settled = new Map();
function settledFor(levels) {
  const key = JSON.stringify(levels);
  const known = settled.get(key);
  if (known && Date.now() - known.at < KEEP_MS) return known.value;
  if (settled.size > 1000) settled.clear();
  const value = mergedFor(levels).then(merged => settle(merged));
  settled.set(key, { at: Date.now(), value });
  value.catch(() => settled.delete(key));
  return value;
}

// The policy for these levels as resolvePolicy() uses it. The caller may change it.
async function policyFor(levels) {
  const { from: _from, ...policy } = await settledFor(levels);
  return globalThis.structuredClone(policy);
}

// One policy with only the District policy above it, for tests of that policy.
async function policyAlone(policyId) {
  const { rows } = await query("SELECT value FROM settings WHERE key = 'default_policy_id'");
  const district = rows[0]?.value;
  return policyFor([...(district ? [{ kind: 'district', policy_id: district }] : []), ...(district === policyId ? [] : [{ kind: 'ou', policy_id: policyId }])]);
}

// Opens sites for one person by an approved request or a code.
function openSites(policy, hosts) {
  const closedBy = list => list.filter(d => !under(d, hosts));
  policy.resolvedDenyDomains = closedBy(policy.resolvedDenyDomains);
  policy.final.deny = closedBy(policy.final.deny);
  policy.resolvedAllowDomains = [...new Set([...policy.resolvedAllowDomains, ...hosts])];
  policy.final.allow = [...new Set([...policy.final.allow, ...hosts])];
}

// What the DNS filter uses for these levels. It checks the District policy's
// categories and blocklists as names are looked up (dns-engine/src/siteRules.js),
// so this leaves out the long lists that settle() adds for Chrome.
async function networkPolicyFor(levels) {
  const { from: _from, resolvedUrlRules: _pages, ...policy } = await mergedFor(levels);
  return policy;
}

const forget = () => settled.clear();

// The policy whose rule blocks a site for a student, for reports.
const BLAMED_SETTING = { default_deny: 'default_action', direct_ip: 'block_direct_ip' };
async function decidedBy(policy, reason, host) {
  if (!policy.levels) return policy.id;
  const merged = await settledFor(policy.levels.map(l => ({ kind: l.kind, policy_id: l.id, target: l.target, tie: l.tie, ...(l.bookmarks && { bookmarks: l.bookmarks }) })));
  return blame(merged, reason, host)?.id ?? policy.id;
}

// The level whose rule blocks the site, or undefined. merged still has its `from`.
function blame({ from, levels, resolvedDenyDomains }, reason, host) {
  const at = reason.startsWith('category:') ? from.categories[reason.slice(9)]
    : BLAMED_SETTING[reason] ? from.settings[BLAMED_SETTING[reason]]
    : reason === 'deny_list' ? from.sites[closest(host, resolvedDenyDomains)] : null;
  return levels[at];
}

module.exports = {
  SETTING, SETTINGS, EVERYONE, setting, isOn, levelsOf, staffLevelsOf, nearest, everyonesLevels, everyStaffLevels, withBookmarks, networkLevels, assignedSubnets, everyNetwork,
  load, merge, mergedFor, settle, policyFor, policyAlone, networkPolicyFor, openSites, decidedBy, blame, forget,
};
