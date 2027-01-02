// Policies > Inheritance: what would change for students if policies inherited by
// level (policyLevels.js), and switching that on and off.
const crypto = require('crypto');
const { query, withTransaction } = require('../db');
const levelsService = require('./policyLevels');
const { SETTING, SETTINGS, setting, everyonesLevels, everyStaffLevels, everyNetwork, load, merge, settle, blame } = levelsService;
const { siteRule, districtBlock } = require('./siteRules');
const { getCategoryForDomain, isBlocklisted } = require('./categoryLookup');
const { buildResolvedPolicy, invalidateAllPolicies, closestPolicies, withChromeSites } = require('./policyResolver');
const { chromeReason, networkReason } = require('./passiveMode');

const LOOKUP = { isBlocklisted, category: getCategoryForDomain };
const MAX_SITES = 200; // shown for each group
const fail = (status, message) => Object.assign(new Error(message), { status });
const districtId = async () => (await query(
  `SELECT p.id, p.name FROM policies p JOIN settings s ON s.key = 'default_policy_id' AND s.value = p.id::text`)).rows[0] || null;

// Students who have the same policy today and would have the same levels.
// → [{ id, policyId, levels, places, people, staff }]
async function groups() {
  const [now, next, staff] = await Promise.all([closestPolicies(), everyonesLevels(), everyStaffLevels()]);
  const all = new Map();
  for (const [who, levels] of staff) {
    const [person, place] = who.split(' '), key = JSON.stringify(['staff', levels]);
    if (!all.has(key)) all.set(key, { id: crypto.createHash('sha256').update(key).digest('hex').slice(0, 16), staff: true, policyId: levels.at(-1).policy_id, levels, places: new Set(), people: new Set() });
    all.get(key).places.add(place);
    all.get(key).people.add(person);
  }
  for (const { student_id, place, policy_id } of now) {
    const levels = next.get(`${student_id} ${place}`) || [];
    const key = JSON.stringify([policy_id, levels]);
    if (!all.has(key)) {
      all.set(key, { id: crypto.createHash('sha256').update(key).digest('hex').slice(0, 16), policyId: policy_id, levels, places: new Set(), people: new Set() });
    }
    all.get(key).places.add(place);
    all.get(key).people.add(student_id);
  }
  return [...all.values()].map(g => ({ ...g, places: [...g.places].sort().reverse(), people: [...g.people] }))
    .sort((a, b) => !!a.staff - !!b.staff || b.people.length - a.people.length);
}

// The first time, every blocklist in use goes into the District policy, where it
// keeps working for everyone. Later, only lists that no policy has.
const listsToAttach = async (first, db = { query }) => (await db.query(
  `SELECT id, name FROM blocklist_sources b WHERE is_active AND ($1 OR NOT EXISTS (SELECT 1 FROM policy_blocklists l WHERE l.source_id = b.id)) ORDER BY name`,
  [first])).rows;

async function rules() {
  const [now, district] = await Promise.all([setting(), districtId()]);
  const attach = await listsToAttach(now === null);
  const { rows } = await query('SELECT id FROM policies');
  const data = await load(rows.map(r => r.id));
  if (district && now !== 'on') {
    const own = data.policies.get(district.id);
    own.lists = [...new Set([...own.lists, ...attach.map(l => l.id)])];
  }
  return { now, district, attach, data };
}

const distinct = (next, district) => [...new Map([...next.values()].map(l => [JSON.stringify(l), l])).values()].filter(l => l[0]?.policy_id === district);

// Every set of levels in use, for students and for networks.
const allLevels = async (district) => {
  const [people, staff, networks] = await Promise.all([everyonesLevels(), everyStaffLevels(), everyNetwork()]);
  return distinct(new Map([...people, ...staff, ...networks.map(n => [n.subnet, n.levels])]), district);
};

// The policies as they are, or while it is off as switching it on would make them.
async function asInherited() {
  const r = await rules();
  if (r.now !== 'on' && r.district) {
    for (const [id, names] of matching(await allLevels(r.district.id), r.data, r.district.id)) r.data.policies.get(id).inherits = names;
  }
  return r;
}

// Today's rules for a policy, in the same form as merge() gives them.
async function today(policyId, { data, allLists }) {
  const row = data.policies.get(policyId);
  const plain = row && Object.fromEntries(Object.entries(row).filter(([, v]) => !(v instanceof Map)));
  const policy = await buildResolvedPolicy(plain || null);
  return { ...policy, blocklistIds: allLists };
}

const show = (name, values) => {
  const [v] = values;
  if (name === 'google_accounts') return v ? `Only ${(values[1] || []).join(', ')}` : 'Off';
  if (name === 'youtube_categories') return v?.mode && v.mode !== 'off' ? 'Limited' : 'Off';
  if (name === 'block_page_message') return v || 'None';
  if (name === 'default_action') return v === 'block' ? 'On' : 'Off';
  if (typeof v === 'boolean' || v === null || v === undefined) return v ? 'On' : 'Off';
  return String(v).replace(/^./, c => c.toUpperCase());
};

// What is different between two sets of rules. network: what the DNS filter will
// use, or null to compare that itself, which only knows whole websites.
async function compare(before, after, { data, network, global, categoryNames, listNames }) {
  const levelName = at => after.levels[at]?.name ?? null;
  const settings = Object.entries(SETTINGS).filter(([name]) => network || ['mode', 'default_action'].includes(name)).map(([name, { columns, label }]) => {
    const [a, b] = [before, after].map(p => show(name, columns.map(c => (c === 'default_action' ? p.defaultAction : p[c]))));
    return { label, before: a, after: b, from: levelName(after.from.settings[name]) };
  }).filter(s => s.before !== s.after);

  const named = slugs => slugs.map(s => ({ name: categoryNames.get(s) || s, from: levelName(after.from.categories[s]) })).sort((a, b) => a.name.localeCompare(b.name));
  const categoriesBlocked = named(after.blockedCategories.filter(s => !before.blockedCategories.includes(s)));
  const categoriesOpened  = named(before.blockedCategories.filter(s => !after.blockedCategories.includes(s)));

  // Every address that either set of rules names.
  const hosts = [...new Set([...global, ...before.resolvedAllowDomains, ...before.resolvedDenyDomains, ...Object.keys(after.from.sites)].map(h => h.toLowerCase()))];
  const sitesBlocked = [], sitesOpened = [];
  const old = { ...before, resolvedAllowDomains: [...before.resolvedAllowDomains, ...global] };
  const oldRule = host => (siteRule(host, before) || siteRule(host, { resolvedAllowDomains: global }));
  const closes = async (host, policy, rule) => {
    if (policy.mode === 'open') return false;
    if (rule === 'deny') return true;
    if (rule === 'allow') return !!policy.closest && !!await districtBlock(host, policy, LOOKUP);
    if (policy.defaultAction === 'block') return true;
    if (await isBlocklisted(host, policy.blocklistIds)) return true;
    return policy.blockedCategories.includes(await getCategoryForDomain(host));
  };
  for (let i = 0; i < hosts.length; i += 200) {
    await Promise.all(hosts.slice(i, i + 200).map(async (host) => {
      const [was, is] = await Promise.all([closes(host, old, oldRule(host)), closes(host, after, siteRule(host, after))]);
      if (was !== is) (is ? sitesBlocked : sitesOpened).push({ host, from: levelName(after.from.sites[host]) });
    }));
  }
  const byHost = (a, b) => a.host.localeCompare(b.host);

  // Sites that a lower level allows but the District policy closes, and ones it
  // opens that the DNS Network Policy still blocks at school.
  const overruled = [], stillBlocked = [];
  for (const { id, kind, name } of after.levels) {
    if (!network) break;
    if (kind === 'district') continue;
    for (const [host, allow] of data.policies.get(id).sites) {
      if (!allow) continue;
      if (await districtBlock(host, after, LOOKUP)) overruled.push({ host, from: name });
      else if (siteRule(host, after) === 'allow' && await networkReason(host, network, [], LOOKUP)) stillBlocked.push({ host, from: name });
    }
  }

  const pagesOf = p => new Map(p.resolvedUrlRules.map(r => [r.pattern, r.rule_type]));
  const [oldPages, newPages] = [pagesOf(before), pagesOf(after)];
  const pages = (network ? [...new Set([...oldPages.keys(), ...newPages.keys()])] : []).filter(p => oldPages.get(p) !== newPages.get(p))
    .map(pattern => ({ pattern, before: oldPages.get(pattern) || null, after: newPages.get(pattern) || null, from: levelName(after.from.pages[pattern]) }));

  const lists = after.mode === 'open' ? [] : before.blocklistIds.filter(id => !after.blocklistIds.includes(id)).map(id => listNames.get(id));
  const cut = list => ({ total: list.length, list: list.slice(0, MAX_SITES) });
  return {
    settings, categories_blocked: categoriesBlocked, categories_opened: categoriesOpened,
    sites_blocked: cut(sitesBlocked.sort(byHost)), sites_opened: cut(sitesOpened.sort(byHost)), pages: cut(pages), lists_off: lists,
    overruled: cut(overruled.sort(byHost)), network_blocks: cut(stillBlocked.sort(byHost)),
  };
}

const isSame = c => !c.settings.length && !c.categories_blocked.length && !c.categories_opened.length
  && !c.sites_blocked.total && !c.sites_opened.total && !c.pages.total && !c.lists_off.length && !c.overruled.total;

// studentId: only what this student has.
async function preview(studentId = null) {
  const [all, r, networks, { rows: categories }, { rows: lists }] = await Promise.all([groups(), rules(), everyNetwork(),
    query('SELECT slug, name FROM website_categories'), query('SELECT id, name FROM blocklist_sources WHERE is_active')]);
  const context = {
    data: r.data, network: merge(networks[0].levels, r.data), global: r.data.global, allLists: lists.map(l => l.id),
    categoryNames: new Map(categories.map(c => [c.slug, c.name])), listNames: new Map(lists.map(l => [l.id, l.name])),
  };
  const nameOf = id => r.data.policies.get(id)?.name || null;
  const found = [];
  for (const g of all.filter(g => !studentId || g.people.includes(studentId))) {
    const after = merge(g.levels, r.data);
    const changes = await compare(await today(g.policyId, context), after, context);
    found.push({
      id: g.id, students: g.people.length, staff: !!g.staff, places: g.places, policy: nameOf(g.policyId),
      levels: after.levels.map(({ kind, id, name, target }) => ({ kind, id, name, target })), same: isSame(changes), changes,
    });
  }
  const onNetworks = [];
  let school; // the policy students at school get from any network today
  for (const { subnet, levels } of studentId ? [] : networks) {
    const now = [...levels].reverse().find(l => l.kind !== 'district');
    const after = merge(levels, r.data);
    const isNetworkToo = !now && levels[0] && (await query('SELECT 1 FROM policies WHERE id = $1 AND is_network_policy', [levels[0].policy_id])).rows[0];
    const policyId = now?.policy_id || (isNetworkToo ? levels[0].policy_id : null);
    const changes = await compare(await today(policyId, context), after, { ...context, network: null });
    if (!subnet) school = policyId;
    // Today a subnet's policy is not for students, so for them more can change.
    const forStudents = subnet && policyId !== school ? await compare(await today(school, context), after, { ...context, network: null }) : null;
    onNetworks.push({ subnet, policy: nameOf(policyId), levels: after.levels.map(({ kind, id, name, target }) => ({ kind, id, name, target })), same: isSame(changes) && (!forStudents || isSame(forStudents)), changes, students: forStudents });
  }
  return { on: r.now === 'on', district: r.district, lists: r.attach.map(l => l.name), groups: found, networks: onNetworks };
}

// Sites this group opened in the last 30 days that would open or close. Counts
// students, never names them.
async function visited(groupId) {
  const group = (await groups()).find(g => g.id === groupId);
  if (!group) throw fail(404, 'These policies changed. Load the preview again.');
  const r = await rules();
  const { rows: lists } = await query('SELECT id FROM blocklist_sources WHERE is_active');
  const [before, after, { rows: sites }] = await Promise.all([
    today(group.policyId, { data: r.data, allLists: lists.map(l => l.id) }).then(withChromeSites), settle(merge(group.levels, r.data)),
    query(`SELECT host, COUNT(DISTINCT user_id)::int AS students FROM (
             SELECT user_id, lower(substring(url from '^https?://(?:[^/@?#]*@)?([^/:?#]+)')) AS host FROM browser_history
             WHERE user_id = ANY($1) AND visited_at > NOW() - INTERVAL '30 days') v
           WHERE host IS NOT NULL GROUP BY host ORDER BY students DESC, host LIMIT 2000`, [group.people]),
  ]);
  const blocked = [], opened = [];
  for (let i = 0; i < sites.length; i += 100) {
    await Promise.all(sites.slice(i, i + 100).map(async ({ host, students }) => {
      const url = `https://${host}/`;
      const [was, is] = await Promise.all([before, after].map(p => chromeReason(url, host, p, p.closest ? [] : r.data.global, LOOKUP_CHROME)));
      if (!was !== !is) (is ? blocked : opened).push({ host, students, from: is ? blame(after, is, host)?.name ?? null : null });
    }));
  }
  const most = (a, b) => b.students - a.students || a.host.localeCompare(b.host);
  return { checked: sites.length, blocked: blocked.sort(most).slice(0, MAX_SITES), opened: opened.sort(most).slice(0, MAX_SITES) };
}
// Sites categorized by hand are already in both sets of rules.
const LOOKUP_CHROME = { ...LOOKUP, chromeSites: async () => new Set() };

// Settings that already match the level above start to inherit, which changes
// nothing for anyone. → Map of policy id -> names
function matching(levelLists, { policies }, district) {
  const different = new Map(), used = new Set();
  const value = (policy, name) => JSON.stringify(SETTINGS[name].columns.map(c => policy[c] ?? null));
  const differ = (id, name) => { if (!different.has(id)) different.set(id, new Set()); different.get(id).add(name); };
  const all = [...levelLists, ...[...policies.keys()].filter(id => id !== district).map(id => [{ kind: 'district', policy_id: district }, { kind: 'ou', policy_id: id, unused: true }])];
  for (const levels of all) {
    const [, last] = levels;
    if (last?.unused && used.has(last.policy_id)) continue;
    levels.forEach((level, at) => {
      if (at === 0) return;
      used.add(level.policy_id);
      const shared = level.tie !== null && level.tie !== undefined && levels.filter(l => l.tie === level.tie).length > 1;
      const above = merge(levels.slice(0, at), { policies, always: [], global: [] });
      above.default_action = above.defaultAction;
      for (const name of Object.keys(SETTINGS)) {
        if (shared || value(above, name) !== value(policies.get(level.policy_id), name)) differ(level.policy_id, name);
      }
    });
  }
  return new Map([...policies].filter(([id]) => id !== district)
    .map(([id, p]) => [id, Object.keys(SETTINGS).filter(name => p.inherits.includes(name) || !different.get(id)?.has(name))]));
}

async function turn(on, userId) {
  const district = await districtId();
  if (on && !district) throw fail(400, 'Choose the District policy first: open a policy and turn on "District Default Policy".');
  const before = await setting();
  if ((before === 'on') === on) return { on };
  const next = on ? await allLevels(district.id) : null;
  await withTransaction(async (client) => {
    if (on) {
      for (const { id } of await listsToAttach(before === null, client)) {
        await client.query('INSERT INTO policy_blocklists (policy_id, source_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [district.id, id]);
      }
      const { rows } = await client.query('SELECT id FROM policies');
      const data = await load(rows.map(r => r.id));
      for (const [id, names] of matching(next, data, district.id)) await client.query('UPDATE policies SET inherits = $2 WHERE id = $1', [id, names]);
    }
    await client.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [SETTING, on ? 'on' : 'off']);
    await client.query(`INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, 'policy_inheritance', 'policy', $2)`, [userId, JSON.stringify({ on })]);
  });
  await invalidateAllPolicies();
  return { on };
}

module.exports = { preview, visited, turn, asInherited, show };
