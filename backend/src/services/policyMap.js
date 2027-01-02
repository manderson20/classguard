// Policies > Policy Map, and the inherited values in the policy editor: which
// level each part of a policy comes from. Read only, apart from move().
//
// While inheritance is off it shows what switching it on would give.
const net = require('net');
const { query, withTransaction } = require('../db');
const { SETTINGS, levelsOf, merge, settle, everyonesLevels, everyStaffLevels, everyNetwork, networkLevels, withBookmarks, blame } = require('./policyLevels');
const { siteRule, districtBlock, closest } = require('./siteRules');
const { getCategoryForDomain, isBlocklisted } = require('./categoryLookup');
const { asInherited, show } = require('./policyInheritance');
const { invalidateAllPolicies } = require('./policyResolver');
const { chromeReason, networkReason, matchesFilter } = require('./passiveMode');
const { openFor, stillOpen } = require('./siteAccess');

const LOOKUP = { isBlocklisted, category: getCategoryForDomain, chromeSites: async () => new Set() };
const MAX_ROWS = 2000;
const MAX_NAMES = 200;
const fail = (status, message) => Object.assign(new Error(message), { status });
const clean = ou => `/${String(ou || '').split('/').filter(Boolean).join('/')}`;
const within = (ou, target) => target === '/' || ou === target || ou.startsWith(`${target}/`);

// Every OU from Google, and ones that people or assignments name.
async function ouPaths() {
  const { rows } = await query(`
    SELECT value AS tree, NULL AS path FROM settings WHERE key = 'google_ous'
    UNION ALL SELECT DISTINCT NULL, google_ou FROM users WHERE google_ou <> ''
    UNION ALL SELECT DISTINCT NULL, target_ou FROM policy_assignments WHERE target_type IN ('ou', 'staff_ou') AND target_ou IS NOT NULL`);
  let synced = [];
  try { synced = JSON.parse(rows.find(r => r.tree)?.tree || '[]').map(ou => ou.path); } catch { /* not synced yet */ }
  return [...new Set([...synced, ...rows.map(r => r.path)].filter(Boolean))].sort();
}

const isOu = a => a.kind === 'ou' || a.kind === 'staff_ou'; // staff_ou: a staff policy
const assignments = async () => (await query(`
  SELECT pa.id, pa.policy_id, pa.target_type AS kind, pa.target_id, pa.target_ou, pa.location AS place, COALESCE(pa.priority, 0) AS priority,
         COALESCE(g.name, u.full_name, u.email) AS name
  FROM policy_assignments pa
  LEFT JOIN groups g ON pa.target_type = 'group' AND g.id = pa.target_id
  LEFT JOIN users  u ON pa.target_type = 'student' AND u.id = pa.target_id
  WHERE pa.target_type IN ('ou', 'staff_ou', 'group', 'student')`)).rows.map(a => (isOu(a) ? { ...a, target_ou: clean(a.target_ou) } : a));

// What a policy sets by itself, in numbers.
function sums(policy, isDistrict) {
  const count = (map, allow) => [...map.values()].filter(v => v === allow).length;
  const own = Object.keys(SETTINGS).filter(name => isDistrict || !policy.inherits.includes(name));
  const set = isDistrict ? [] : own.filter(name => name !== 'managed_bookmarks');
  return {
    id: policy.id, name: policy.name,
    sites: count(policy.sites, false) + count(policy.pages, false), categories: count(policy.categories, false), blocklists: policy.lists.length,
    allows: count(policy.sites, true) + count(policy.pages, true) + count(policy.categories, true), settings: set.length,
    bookmarks: own.includes('managed_bookmarks') && policy.allow_bookmarks ? 'on' : own.includes('managed_bookmarks') && !isDistrict ? 'off' : null,
    open: policy.mode === 'open' && (isDistrict || set.includes('mode')),
    only_allowed: policy.default_action === 'block' && policy.mode !== 'open' && (isDistrict || set.includes('default_action')),
  };
}

// Subnets that are documented or have a policy, each under the one that holds it.
const SUBNETS = `
  WITH all_subnets AS (
    SELECT DISTINCT ON (subnet) subnet, name FROM (
      SELECT subnet, name, 0 AS n FROM ipam_subnets UNION ALL SELECT target_subnet, NULL, 1 FROM policy_assignments WHERE target_type = 'subnet' AND target_subnet IS NOT NULL
    ) s ORDER BY subnet, n)
  SELECT a.subnet::text AS subnet, a.name, (SELECT COUNT(*)::int FROM all_subnets b WHERE a.subnet << b.subnet) AS depth,
         ARRAY(SELECT policy_id FROM policy_assignments p WHERE p.target_type = 'subnet' AND p.target_subnet = a.subnet ORDER BY policy_id) AS policies
  FROM all_subnets a ORDER BY a.subnet`;
const isNetworkPolicy = async id => !!(await query('SELECT 1 FROM policies WHERE id = $1 AND is_network_policy', [id || null])).rows[0];

// The OU tree with its policies, the networks with theirs, and the groups and students that have one.
// names: may the students without an OU policy be named?
async function map({ names = false } = {}) {
  const [r, all, paths, chains, { rows: subnets }, { rows: counts }, { rows: members }, { rows: staff }] = await Promise.all([asInherited(), assignments(), ouPaths(), everyNetwork(), query(SUBNETS),
    query(`SELECT google_ou AS ou, COUNT(*)::int AS students FROM users WHERE role = 'student' AND is_active IS NOT FALSE GROUP BY 1`),
    query(`SELECT gm.group_id, COUNT(*)::int AS students FROM group_members gm JOIN users u ON u.id = gm.user_id AND u.role = 'student' AND u.is_active IS NOT FALSE
           WHERE gm.group_id IN (SELECT target_id FROM policy_assignments WHERE target_type = 'group') GROUP BY 1`),
    query(`SELECT google_ou AS ou, COUNT(*)::int AS staff FROM users WHERE role <> 'student' AND is_active IS NOT FALSE AND google_ou <> '' GROUP BY 1`)]);
  const policies = new Map([...r.data.policies].map(([id, p]) => [id, sums(p, id === r.district?.id)]));
  const top = r.district && policies.get(r.district.id);
  if (top && !top.open) { // the always-blocked categories count as blocked there
    const own = r.data.policies.get(r.district.id).categories;
    top.categories = new Set([...r.data.always.filter(slug => own.get(slug) !== true), ...[...own].filter(([, allow]) => !allow).map(([slug]) => slug)]).size;
  }
  const ous = new Map();
  for (const path of ['/', ...paths.map(clean)]) {
    const parts = path.split('/').filter(Boolean);
    for (let i = 1; i <= parts.length; i++) ous.set(`/${parts.slice(0, i).join('/')}`, { path: `/${parts.slice(0, i).join('/')}`, name: parts[i - 1], depth: i - 1, students: 0, staff: 0, policies: [] });
  }
  const at = ({ policy_id, place }) => ({ ...policies.get(policy_id), place });
  if (all.some(a => isOu(a) && a.target_ou === '/')) ous.set('/', { path: '/', name: 'Whole Organization', depth: 0, students: 0, staff: 0, policies: [] });
  for (const a of all) if (isOu(a)) ous.get(a.target_ou).policies.push({ ...at(a), ...(a.kind === 'staff_ou' && { for_staff: true }) });
  for (const { ou, staff: n } of staff) for (const node of ous.values()) if (within(clean(ou), node.path)) node.staff += n;
  let students = 0, uncovered = 0;
  for (const { ou, students: n } of counts) {
    students += n;
    const path = ou ? clean(ou) : null;
    let covered = false;
    for (const node of path ? ous.values() : []) if (within(path, node.path)) { node.students += n; covered ||= node.policies.some(p => !p.for_staff); }
    if (!covered) uncovered += n;
  }
  const byName = (a, b) => (a.name || '').localeCompare(b.name || '');
  const order = (a, b) => {
    const [x, y] = [a.path, b.path].map(p => p.split('/').filter(Boolean));
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i].localeCompare(y[i], undefined, { numeric: true });
    return x.length - y.length;
  };
  const perGroup = new Map(members.map(m => [m.group_id, m.students]));
  const { rows: without } = names && uncovered ? await query(`
    SELECT u.id, COALESCE(u.full_name, u.email) AS name, u.google_ou AS ou FROM users u
    WHERE u.role = 'student' AND u.is_active IS NOT FALSE AND NOT EXISTS (
      SELECT 1 FROM unnest($1::text[]) AS t(ou) WHERE t.ou = '/' OR u.google_ou = t.ou OR starts_with(u.google_ou, t.ou || '/'))
    ORDER BY 2 LIMIT ${MAX_NAMES}`, [all.filter(a => a.kind === 'ou').map(a => a.target_ou)]) : { rows: [] };
  return {
    on: r.now === 'on', district: top, students,
    ous: [...ous.values()].sort(order), uncovered: { total: uncovered, students: without },
    network: { policy: chains[0].levels.filter(l => l.kind === 'network').map(l => policies.get(l.policy_id))[0] || null, same: chains[0].levels.length === 1 && await isNetworkPolicy(r.district?.id) },
    subnets: subnets.map(s => ({ ...s, policies: s.policies.map(id => policies.get(id)) })),
    groups: all.filter(a => a.kind === 'group').map(a => ({ id: a.target_id, name: a.name, priority: a.priority, students: perGroup.get(a.target_id) || 0, policy: at(a) }))
      .sort((a, b) => b.priority - a.priority || byName(a, b)),
    singles: all.filter(a => a.kind === 'student').map(a => ({ id: a.target_id, name: a.name, policy: at(a) })).sort(byName),
  };
}

const districtLevel = r => (r.district ? [{ kind: 'district', policy_id: r.district.id, target: null, tie: null }] : []);
// The District policy and the OU policies down to one OU, as levelsOf() orders them.
// kind: 'ou' for students, 'staff_ou' for staff.
const levelsAt = (ou, place, all, r, kind = 'ou') => withBookmarks([...districtLevel(r), ...all
  .filter(a => a.kind === kind && within(ou, a.target_ou) && [place, 'any'].includes(a.place))
  .sort((a, b) => a.target_ou.length - b.target_ou.length || (a.place !== 'any') - (b.place !== 'any') || a.policy_id.localeCompare(b.policy_id))
  .map(a => ({ kind: 'ou', policy_id: a.policy_id, target: a.target_ou, tie: null, assignment: a.id }))],
// The unit whose Google bookmarks count there: the nearest one up that has its own.
[...r.data.bookmarks.keys()].filter(unit => within(ou, clean(unit))).sort((a, b) => b.length - a.length)[0]);

// The OU that all students of a group are in.
async function sharedOu(groupId) {
  const { rows } = await query(
    `SELECT DISTINCT google_ou FROM users u JOIN group_members gm ON gm.user_id = u.id WHERE gm.group_id = $1 AND u.role = 'student' AND u.is_active IS NOT FALSE`, [groupId]);
  const all = rows.map(r => (r.google_ou || '').split('/').filter(Boolean));
  if (!all.length) return '/';
  const same = all[0].findIndex((part, i) => all.some(p => p[i] !== part));
  return `/${(same < 0 ? all[0] : all[0].slice(0, same)).join('/')}`;
}

// Everything these levels give together and the level it comes from (its place in
// `levels`). start: where this level begins, so that what is above it can be
// shown beside it. null when it has nothing of its own.
async function explain(levels, r, start = null) {
  const merged = merge(levels, r.data);
  const above = start ? merge(levels.slice(0, start), r.data) : null;
  const [{ rows: categories }, { rows: lists }, { rows: videos }] = await Promise.all([
    query('SELECT slug, name FROM website_categories ORDER BY name'),
    query('SELECT id, name, domain_count FROM blocklist_sources WHERE is_active ORDER BY name'),
    query('SELECT DISTINCT ON (video_id) video_id, title FROM youtube_video_rules WHERE policy_id = ANY($1) ORDER BY video_id, title NULLS LAST', [levels.map(l => l.policy_id)]),
  ]);
  const value = (at, name) => SETTINGS[name].columns.map(c => r.data.policies.get(levels[at].policy_id)[c]);
  const setting = (at, name) => (at === undefined ? null : { from: at, shown: show(name, value(at, name)), values: Object.fromEntries(SETTINGS[name].columns.map((c, i) => [c, value(at, name)[i]])) });
  const here = at => start !== null && at >= start;

  const settings = Object.entries(SETTINGS).filter(([name]) => merged.from.settings[name] !== undefined).map(([name, { label, strict }]) => {
    const now = setting(merged.from.settings[name], name), before = above && setting(above.from.settings[name], name);
    return { name, label, ...now, above: before, looser: !!before && here(now.from) && strict(now.values[SETTINGS[name].columns[0]]) < strict(before.values[SETTINGS[name].columns[0]]) };
  });
  const blockedIn = p => new Set(p?.blockedCategories);
  const [blocked, blockedAbove, final] = [blockedIn(merged), blockedIn(above), new Set(merged.final.categories)];
  const allowed = new Set(merged.resolvedAllowDomains), finalSites = new Set(merged.final.deny);
  const global = new Set(r.data.global);
  const own = levels.slice(start ?? levels.length).map(l => r.data.policies.get(l.policy_id));
  const marks = new Set(merged.from.bookmarks); // listed apart, they are not typed in here
  const hosts = Object.keys(merged.from.sites).filter(h => !marks.has(h)).sort();
  const mine = h => here(merged.from.sites[h]);
  const sites = [...hosts.filter(mine), ...hosts.filter(h => !mine(h))].slice(0, MAX_ROWS).map((host) => {
    const rule = mine(host) && above && siteRule(host, above);
    return {
      host, allow: allowed.has(host), from: merged.from.sites[host], final: finalSites.has(host), always: global.has(host) && !here(merged.from.sites[host]),
      above: rule ? { allow: rule === 'allow', from: above.from.sites[closest(host, rule === 'allow' ? above.resolvedAllowDomains : above.resolvedDenyDomains)] } : null,
    };
  });
  const closed = [];
  if (start) for (const host of new Set(own.flatMap(p => [...p.sites].filter(([, allow]) => allow).map(([h]) => h)))) {
    const reason = await districtBlock(host, merged, LOOKUP);
    if (reason) closed.push({ host, reason });
  }
  const ruleOf = new Map(merged.resolvedUrlRules.map(p => [p.pattern, p.rule_type === 'allow']));
  const openVideos = new Set(merged.youtubeAllowVideos), titles = new Map(videos.map(v => [v.video_id, v.title]));
  return {
    levels: merged.levels.map(({ kind, id, name, target }) => ({ kind, id, name, target })), start, settings,
    categories: categories.map(({ slug, name }) => ({
      slug, name, blocked: blocked.has(slug), from: merged.from.categories[slug] ?? null, final: final.has(slug), always: r.data.always.includes(slug),
      above: above ? { blocked: blockedAbove.has(slug), from: above.from.categories[slug] ?? null } : null,
    })),
    sites, site_total: hosts.length, closed,
    bookmarks: { unit: levels.findLast(l => l.bookmarks)?.bookmarks ?? null, total: marks.size, list: [...marks].sort().slice(0, MAX_ROWS) },
    pages: Object.entries(merged.from.pages).filter(([pattern]) => !marks.has(pattern)).slice(0, MAX_ROWS).map(([pattern, from]) => ({ pattern, allow: !!ruleOf.get(pattern), from })),
    blocklists: lists.map(l => ({ ...l, from: merged.from.blocklists[l.id] ?? null })),
    videos: Object.entries(merged.from.videos).slice(0, MAX_ROWS).map(([id, from]) => ({ id, title: titles.get(id) || null, allow: openVideos.has(id), from })),
  };
}

const PLACES = ['any', 'on_campus', 'off_campus'];
const placeOf = place => (PLACES.includes(place) ? place : 'any');

async function forOu(path, place, who) {
  const ou = clean(path);
  const [r, all] = await Promise.all([asInherited(), assignments()]);
  const levels = levelsAt(ou, placeOf(place), all, r, who === 'staff' ? 'staff_ou' : 'ou');
  if (who === 'staff' && !levels.some(l => l.kind === 'ou')) return { on: r.now === 'on', unfiltered: true };
  const start = levels.findIndex(l => l.kind === 'ou' && l.target === ou);
  return { on: r.now === 'on', ...await explain(levels, r, start < 0 ? null : start) };
}

// An address or a subnet as typed, or null for none.
function networkAddress(text) {
  const at = String(text || '').trim();
  if (!at) return null;
  const [ip, size, more] = at.split('/');
  const good = net.isIP(ip) && more === undefined && (size === undefined || (/^\d{1,3}$/.test(size) && Number(size) <= (net.isIPv6(ip) ? 128 : 32)));
  if (!good) throw fail(400, 'Enter an address such as 10.0.0.25, or a network such as 10.0.0.0/24');
  return at;
}

// What a device on the school network gets, before anyone signs in: by its address
// or a subnet, or on any network.
async function forNetwork(address, site) {
  const at = networkAddress(address);
  const [r, levels] = await Promise.all([asInherited(), networkLevels(at)]);
  // For a network with its own policy, what is above it can be shown beside it.
  const own = levels.at(-1)?.kind === 'network' ? !at : levels.at(-1)?.kind === 'subnet' && levels.at(-1).target === at;
  const result = { on: r.now === 'on', address: at, ...await explain(levels, r, own ? levels.findIndex(l => l.kind === levels.at(-1).kind && l.target === levels.at(-1).target) : null), sums: levels.map(l => sums(r.data.policies.get(l.policy_id), l.kind === 'district')) };
  if (!site) return result;
  const host = hostOf(site), merged = merge(levels, r.data);
  const reason = await networkReason(host, merged, [], LOOKUP);
  const rules = await Promise.all(levels.map(l => says(r.data.policies.get(l.policy_id), l.kind, host, r.data.always)));
  return { ...result, site: { host, blocked: !!reason, reason, levels: rules, decides: await decides({ ...merged, resolvedUrlRules: [] }, reason, host, r.data) } };
}

// A policy with the levels above it. It can be assigned in more than one place;
// assignment chooses which.
async function forPolicy(id, assignment) {
  const [r, all, everyone, staff, networks] = await Promise.all([asInherited(), assignments(), everyonesLevels(), everyStaffLevels(), everyNetwork()]);
  if (!r.data.policies.has(id)) throw fail(404, 'Policy not found');
  const forStaff = r.data.policies.get(id).for_staff;
  const reached = new Set([...(forStaff ? staff : everyone)].filter(([, levels]) => levels.some(l => l.policy_id === id)).map(([key]) => key.split(' ')[0])).size;
  const order = ['ou', 'staff_ou', 'group', 'student'];
  const places = all.filter(a => a.policy_id === id)
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (a.target_ou || '').length - (b.target_ou || '').length || (a.name || a.target_ou).localeCompare(b.name || b.target_ou));
  // For a policy on networks, the whole chain is known already.
  for (const { subnet, levels: chain } of networks) {
    const last = chain.at(-1);
    if (last?.kind === (subnet ? 'subnet' : 'network') && chain.some(l => l.policy_id === id && l.kind === last.kind && l.target === last.target)) {
      places.push({ id: subnet || 'network', kind: last.kind, name: subnet || 'All School Networks', place: 'on_campus', chain: [...chain.filter(l => l.policy_id !== id), chain.find(l => l.policy_id === id && l.kind === last.kind)] });
    }
  }
  const chosen = places.find(a => a.id === assignment) || places[0];
  const self = { kind: !chosen || isOu(chosen) ? 'ou' : chosen.kind, policy_id: id, target: chosen ? chosen.target_ou || chosen.name : null, tie: null };
  let levels;
  if (id === r.district?.id) levels = [self];
  else if (!chosen) levels = [...districtLevel(r), self];
  else if (chosen.chain) levels = chosen.chain;
  else if (isOu(chosen)) {
    levels = levelsAt(chosen.target_ou, chosen.place, all, r, chosen.kind);
    levels = levels.slice(0, levels.findIndex(l => l.assignment === chosen.id) + 1);
  } else if (chosen.kind === 'group') levels = [...levelsAt(await sharedOu(chosen.target_id), chosen.place, all, r), self];
  else {
    levels = (await levelsOf(chosen.target_id, chosen.place)).filter(l => l.kind !== 'student' || l.policy_id === id);
    levels = levels.slice(0, levels.findLastIndex(l => l.policy_id === id) + 1);
    if (!levels.length) levels = [...districtLevel(r), self]; // an account that isn't a student any more
  }
  const isDistrict = id === r.district?.id;
  if (isDistrict) levels[0].kind = 'district';
  return {
    on: r.now === 'on', district: isDistrict, for_staff: forStaff, students: reached, assignment: chosen?.id || null,
    assignments: places.map(a => ({ id: a.id, kind: isOu(a) ? 'ou' : a.kind, name: a.target_ou || a.name, place: a.place })),
    ...await explain(levels, r, isDistrict ? 0 : levels.length - 1),
  };
}

// What one policy says about a site, by itself.
async function says(policy, kind, host, always) {
  const isDistrict = kind === 'district';
  const sets = name => isDistrict || !policy.inherits.includes(name);
  if (policy.mode === 'open' && sets('mode')) return { rule: 'open' };
  const lists = { closest: true, resolvedAllowDomains: [], resolvedDenyDomains: [] };
  for (const [h, allow] of policy.sites) lists[allow ? 'resolvedAllowDomains' : 'resolvedDenyDomains'].push(h);
  const site = siteRule(host, lists);
  if (site) return { rule: site, why: 'website' };
  if (policy.lists.length && await isBlocklisted(host, policy.lists)) return { rule: 'deny', why: 'blocklist' };
  const category = await getCategoryForDomain(host);
  const own = policy.categories.get(category);
  if (own !== undefined) return { rule: own ? 'allow' : 'deny', why: 'category' };
  if (isDistrict && always.includes(category)) return { rule: 'deny', why: 'category' };
  return policy.default_action === 'block' && sets('default_action') ? { rule: 'deny', why: 'default' } : { rule: null };
}

// One student's levels, and for a site what each of them says and which decides.
async function forStudent(id, place, site) {
  const { rows: [student] } = await query(`SELECT id, COALESCE(full_name, email) AS name, google_ou AS ou FROM users WHERE id::text = $1 AND role = 'student'`, [String(id)]);
  if (!student) throw fail(404, 'Student not found');
  const [r, levels] = await Promise.all([asInherited(), levelsOf(student.id, placeOf(place))]);
  const result = { on: r.now === 'on', student, ...await explain(levels, r), sums: levels.map(l => sums(r.data.policies.get(l.policy_id), l.kind === 'district')) };
  if (!site) return result;
  const host = hostOf(site);
  const merged = await settle(merge(levels, r.data));
  const reason = await chromeReason(`https://${host}/`, host, merged, [], LOOKUP);
  // At school, a website must also be open on the network the student is on.
  const open = stillOpen(await openFor(student.id, levels.map(l => l.policy_id)));
  const [school, ...subnets] = place === 'off_campus' ? [] : await Promise.all((await everyNetwork()).map(async n => (
    { subnet: n.subnet, reason: await networkReason(host, merge(n.levels, r.data), [...open, ...stillOpen(await openFor(null, n.levels.map(l => l.policy_id)))], LOOKUP) })));
  const onNetwork = school?.reason ?? null;
  const rules = await Promise.all(levels.map(l => says(r.data.policies.get(l.policy_id), l.kind, host, r.data.always)));
  return { ...result, site: { host, blocked: !!reason, reason, levels: rules, bookmark: merged.from.bookmarks.includes(closest(host, merged.resolvedAllowDomains)), on_network: onNetwork, other_networks: subnets.filter(n => !n.reason !== !onNetwork), decides: await decides(merged, reason, host, r.data) } };
}

// The place in `levels` of the one whose rule counts, or null if none has a rule.
async function decides(merged, reason, host, { policies }) {
  const page = merged.resolvedUrlRules.filter(p => matchesFilter(`https://${host}/`, p.pattern)).sort((a, b) => b.priority - a.priority)[0];
  if (page && (reason === 'url_rule' || !reason)) return merged.from.pages[page.pattern] ?? null;
  if (reason === 'blocklist') {
    for (const [at, { id }] of merged.levels.entries()) {
      const { lists } = policies.get(id);
      if (lists.length && await isBlocklisted(host, lists)) return at;
    }
    return null;
  }
  if (reason) { const level = blame(merged, reason, host); return level ? merged.levels.indexOf(level) : null; }
  const allowed = closest(host, merged.resolvedAllowDomains);
  return (allowed ? merged.from.sites[allowed] : merged.from.categories[await getCategoryForDomain(host)]) ?? null;
}

function hostOf(text) {
  const host = String(text).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[/?#:]/)[0].replace(/\.$/, '');
  if (!/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(host)) throw fail(400, 'Enter a website, such as example.com');
  return host;
}

// Takes a block out of the District policy, where it is final, and puts it in
// another policy, where a lower level can change it.
const MOVES = {
  site: {
    take: `DELETE FROM policy_domain_rules WHERE policy_id = $1 AND domain = $2 AND rule_type = 'deny' RETURNING 1`,
    give: `INSERT INTO policy_domain_rules (policy_id, domain, rule_type) VALUES ($1, $2, 'deny') ON CONFLICT (policy_id, domain) DO UPDATE SET rule_type = 'deny'`,
  },
  category: {
    take: `DELETE FROM policy_category_rules WHERE policy_id = $1 AND action = 'block' AND category_id = (SELECT id FROM website_categories WHERE slug = $2 AND NOT is_blocked_default) RETURNING 1`,
    give: `INSERT INTO policy_category_rules (policy_id, category_id, action) SELECT $1, id, 'block' FROM website_categories WHERE slug = $2
           ON CONFLICT (policy_id, category_id) DO UPDATE SET action = 'block'`,
  },
  blocklist: {
    take: 'DELETE FROM policy_blocklists WHERE policy_id = $1 AND source_id::text = $2 RETURNING 1',
    give: 'INSERT INTO policy_blocklists (policy_id, source_id) VALUES ($1, $2::uuid) ON CONFLICT DO NOTHING',
  },
};
async function move({ kind, value, policy_id: to }, userId) {
  const sql = Object.hasOwn(MOVES, kind) && MOVES[kind];
  if (!sql || typeof value !== 'string' || typeof to !== 'string') throw fail(400, 'Choose a block and a policy');
  const { rows: [found] } = await query(
    `SELECT p.name, s.value AS district FROM policies p, settings s WHERE p.id::text = $1 AND s.key = 'default_policy_id'`, [to]);
  if (!found) throw fail(404, 'Policy not found');
  if (found.district === to) throw fail(400, 'Choose a policy below the District policy');
  await withTransaction(async (client) => {
    const { rows } = await client.query(sql.take, [found.district, value]);
    if (!rows.length) throw fail(404, 'The District policy has no block of its own for this.');
    await client.query(sql.give, [to, value]);
    await client.query(`INSERT INTO audit_log (actor_id, action, target_type, target_id, details) VALUES ($1, 'policy_block_moved', 'policy', $2, $3)`,
      [userId, to, JSON.stringify({ kind, value, from: found.district })]);
  });
  await invalidateAllPolicies();
  return { moved: value, to: found.name };
}

module.exports = { map, ouPaths, forOu, forPolicy, forNetwork, forStudent, move, hostOf, networkAddress };
