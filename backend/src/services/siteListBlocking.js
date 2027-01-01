// The "Choose what's blocked" step of the website list import: turns block and
// don't-block choices into policy rules, and takes them back on undo.
//
// Each policy has its own choices. How a choice becomes a rule:
//   Block a category       the policy blocks the category (all sites in it)
//   Block a site           a Block rule, unless its category already does it
//   Don't block            an Allow rule for the listed site, only where
//                          something would block it. The category itself is
//                          never opened, so its other sites stay blocked.
const { query } = require('../db');
const { ouWithin } = require('./ouMatch');
const redis = require('../redis');
const { withParents } = require('./siteSuggest');
const { invalidateNetworkPolicy } = require('./policyResolver');
const { forgetManualSites } = require('./manualSites');

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const bad = message => Object.assign(new Error(message), { status: 400 });
const CHOICES = ['block', 'allow'];

// Every policy with who it reaches, the categories it blocks, and its rules
// that already cover one of these sites.
async function policiesFor(hosts, db = { query }) {
  const names = [...new Set(hosts.flatMap(withParents))];
  const { rows: policies } = await db.query(`
    SELECT p.id, p.name, p.is_network_policy AS network, p.default_action, p.mode,
           p.id::text = (SELECT value FROM settings WHERE key = 'default_policy_id') AS is_default,
           ARRAY(SELECT wc.slug FROM website_categories wc
                 LEFT JOIN policy_category_rules r ON r.category_id = wc.id AND r.policy_id = p.id
                 WHERE r.action = 'block' OR (wc.is_blocked_default AND r.action IS DISTINCT FROM 'allow')) AS blocked,
           COALESCE((SELECT jsonb_agg(DISTINCT jsonb_build_object('type', a.target_type, 'location', a.location,
                       'name', COALESCE(g.name, u.full_name, a.target_ou, a.target_subnet::text)))
                     FROM policy_assignments a
                     LEFT JOIN groups g ON a.target_type = 'group' AND g.id = a.target_id
                     LEFT JOIN users u ON a.target_type = 'student' AND u.id = a.target_id
                     WHERE a.policy_id = p.id), '[]') AS targets,
           -- Only student accounts get a policy in Chrome.
           EXISTS (SELECT 1 FROM policy_assignments a JOIN users u ON u.role = 'student' AND CASE a.target_type
                     WHEN 'student' THEN u.id = a.target_id
                     WHEN 'ou' THEN ${ouWithin('u.google_ou', 'a.target_ou')}
                     WHEN 'group' THEN EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = a.target_id AND m.user_id = u.id)
                     ELSE false END
                   WHERE a.policy_id = p.id) AS has_students,
           COALESCE((SELECT jsonb_object_agg(r.domain, r.rule_type) FROM policy_domain_rules r
                     WHERE r.policy_id = p.id AND r.domain = ANY($1)), '{}') AS rules
    FROM policies p ORDER BY p.is_network_policy DESC, is_default DESC NULLS LAST, p.name`, [names]);
  return policies.map(p => ({ ...p, is_default: !!p.is_default }));
}

async function onBlocklist(hosts) {
  const names = [...new Set(hosts.flatMap(withParents))];
  const hit = new Set();
  for (let i = 0; i < names.length; i += 5000) {
    const part = names.slice(i, i + 5000);
    const pipe = redis.pipeline();
    for (const d of part) pipe.sismember('classguard:blocklist:domains', d);
    (await pipe.exec()).forEach(([err, yes], j) => { if (err) throw err; if (yes) hit.add(part[j]); });
  }
  return hit;
}

// blocking: [{ policy_id, categories: { slug: choice }, sites: { host: choice } }],
// one entry per policy, so a site can be blocked for students and not for staff.
// sites: Map of host -> slug. Returns only the entries that choose something.
function checkChoices(blocking, sites, slugs) {
  if (blocking == null) return [];
  if (!Array.isArray(blocking)) throw bad('Choose which policies to change');
  const seen = new Set();
  return blocking.map(b => ({ policy_id: b?.policy_id, categories: b?.categories || {}, sites: b?.sites || {} })).filter((b) => {
    if (!UUID.test(b.policy_id) || seen.has(b.policy_id)) throw bad('Choose which policies to change');
    seen.add(b.policy_id);
    const choices = [...Object.values(b.categories), ...Object.values(b.sites)];
    if (!choices.every(c => CHOICES.includes(c))) throw bad('Choose block or don’t block');
    if (Object.keys(b.categories).some(s => !slugs.has(s))) throw bad('One of those categories no longer exists');
    if (Object.keys(b.sites).some(h => !sites.has(h))) throw bad('A blocking choice is for a site that isn’t in the list');
    return choices.length > 0;
  });
}

const choiceFor = (b, host, slug) => (Object.hasOwn(b.sites, host) ? b.sites[host] : Object.hasOwn(b.categories, slug) ? b.categories[slug] : null);
const hasChoice = (blocking, host, slug) => blocking.some(b => choiceFor(b, host, slug));

// Returns { changes, stillOpen }. stillOpen: per policy, sites meant to be
// blocked that an allow rule or the allow list keeps open.
async function applyChoices(client, { blocking, sites, idOf, userId }) {
  if (!blocking.length) return { changes: [], stillOpen: [] };
  const hosts = [...sites.keys()];
  const policies = new Map((await policiesFor(hosts, client)).map(p => [p.id, p]));
  if (blocking.some(b => !policies.has(b.policy_id))) throw bad('One of those policies no longer exists');
  const listed = await onBlocklist(hosts);
  const { rows: open } = await client.query('SELECT domain FROM allowlist_overrides');
  const openAll = new Set(open.map(r => r.domain));
  const { rows: catRules } = await client.query(
    'SELECT policy_id, category_id, action FROM policy_category_rules WHERE policy_id = ANY($1)', [blocking.map(b => b.policy_id)]);
  const actionNow = new Map(catRules.map(r => [`${r.policy_id} ${r.category_id}`, r.action]));

  const changes = [];
  const stillOpen = [];
  for (const b of blocking) {
    const p = policies.get(b.policy_id);
    const blocked = new Set(p.blocked);
    for (const [slug, choice] of Object.entries(b.categories)) {
      if (choice !== 'block' || blocked.has(slug)) continue;
      const category_id = idOf.get(slug);
      changes.push({ policy_id: p.id, category_id, before: actionNow.get(`${p.id} ${category_id}`) ?? null, after: 'block' });
      blocked.add(slug);
    }
    const open = [];
    for (const [host, slug] of sites) {
      const choice = choiceFor(b, host, slug);
      if (!choice) continue;
      const all = withParents(host);
      const up  = all.filter(d => d !== host);
      const now = p.rules[host] ?? null;
      let after = now;
      if (choice === 'block') {
        // A choice for a whole category leaves a site's own Allow rule alone.
        if (now === 'allow' ? Object.hasOwn(b.sites, host) : !blocked.has(slug)) after = 'deny';
        if (after === 'allow' || up.some(d => p.rules[d] === 'allow') || all.some(d => openAll.has(d))) open.push(host);
      } else if (blocked.has(slug) || now === 'deny' || p.default_action === 'block'
          || up.some(d => p.rules[d] === 'deny') || all.some(d => listed.has(d))) {
        after = 'allow';
      }
      if (after !== now) changes.push({ policy_id: p.id, domain: host, before: now, after });
    }
    if (open.length) stillOpen.push({ policy: p.name, sites: open });
  }
  await write(client, changes, 'after', userId);
  return { changes, stillOpen };
}

// Sets each rule to its `before` or `after` value; null removes the rule.
async function write(client, changes, field, userId = null) {
  const rows = JSON.stringify(changes.map(c => ({ ...c, value: c[field] })));
  const FROM = 'FROM jsonb_to_recordset($1::jsonb) AS c(policy_id uuid, category_id uuid, domain text, value text)';
  await client.query(
    `INSERT INTO policy_category_rules (policy_id, category_id, action)
     SELECT c.policy_id, c.category_id, c.value ${FROM}
     WHERE c.category_id IS NOT NULL AND c.value IS NOT NULL
     ON CONFLICT (policy_id, category_id) DO UPDATE SET action = EXCLUDED.action`, [rows]);
  await client.query(
    `INSERT INTO policy_domain_rules (policy_id, domain, rule_type, added_by)
     SELECT c.policy_id, c.domain, c.value, $2 ${FROM}
     WHERE c.domain IS NOT NULL AND c.value IS NOT NULL
     ON CONFLICT (policy_id, domain) DO UPDATE SET rule_type = EXCLUDED.rule_type`, [rows, userId]);
  await client.query(
    `DELETE FROM policy_category_rules r USING (SELECT * ${FROM}) c
     WHERE c.value IS NULL AND r.policy_id = c.policy_id AND r.category_id = c.category_id`, [rows]);
  await client.query(
    `DELETE FROM policy_domain_rules r USING (SELECT * ${FROM}) c
     WHERE c.value IS NULL AND r.policy_id = c.policy_id AND r.domain = c.domain`, [rows]);
}

const keyOf = c => `${c.policy_id} ${c.category_id || c.domain}`;

// Takes back an import's rules. A rule someone changed since then stays.
// Returns { undone, kept }.
async function revertChoices(client, importId, changes) {
  if (!changes.length) return { undone: 0, kept: 0 };
  const ids = [...new Set(changes.map(c => c.policy_id))];
  const { rows: policies } = await client.query('SELECT id FROM policies WHERE id = ANY($1)', [ids]);
  const { rows: cats } = await client.query('SELECT id FROM website_categories');
  const exists = new Set([...policies, ...cats].map(r => r.id));
  const { rows: now } = await client.query(
    `SELECT policy_id, category_id, NULL AS domain, action AS value FROM policy_category_rules WHERE policy_id = ANY($1)
     UNION ALL SELECT policy_id, NULL, domain, rule_type FROM policy_domain_rules WHERE policy_id = ANY($1)`, [ids]);
  const value = new Map(now.map(r => [keyOf(r), r.value]));
  const revert = changes.filter(c => exists.has(c.policy_id) && (!c.category_id || exists.has(c.category_id))
    && (value.get(keyOf(c)) ?? null) === c.after);
  await write(client, revert, 'before');

  // If a later import replaced one of these rules, undoing that one must not
  // bring back what is being undone now.
  const mine = new Map(changes.map(c => [keyOf(c), c]));
  const { rows: later } = await client.query(
    `SELECT id, policy_changes FROM category_imports
     WHERE created_at > (SELECT created_at FROM category_imports WHERE id = $1) AND policy_changes <> '[]'
     ORDER BY created_at`, [importId]);
  for (const other of later) {
    let touched = false;
    for (const c of other.policy_changes) {
      const m = mine.get(keyOf(c));
      if (!m) continue;
      if (c.before === m.after) { c.before = m.before; touched = true; }
      mine.delete(keyOf(c));
    }
    if (touched) await client.query('UPDATE category_imports SET policy_changes = $2 WHERE id = $1', [other.id, JSON.stringify(other.policy_changes)]);
  }
  return { undone: revert.length, kept: changes.length - revert.length };
}

// Student policies are cached for a minute and refresh by themselves.
async function refreshPolicies() {
  forgetManualSites();
  await invalidateNetworkPolicy();
  await redis.del('classguard:dns:network-policy', 'classguard:dns:subnet-policies');
}

module.exports = { policiesFor, checkChoices, hasChoice, applyChoices, revertChoices, refreshPolicies };
