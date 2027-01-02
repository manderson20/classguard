// What ClassGuard would have blocked while it isn't blocking, and how that
// compares with another filter's list.
//
// Three sources feed the results:
//   chrome   pages students open or try to open, checked here against the
//            rules their Chrome extension and the DNS filter would apply
//   network  what the DNS engine logs as dry_run_blocked
//   mac      the same from the Mac app's site filter
//
// "tried" is counted when a page starts to load and "opened" when it finished.
// A site another filter blocks is tried but never opened, which is how the two
// can be compared while both are running.
const net = require('net');
const { noFormula } = require('./spreadsheet');
const { query } = require('../db');
const { resolvePolicy, resolveNetworkPolicy, buildResolvedPolicy } = require('./policyResolver');
const { getCategoryForDomain, isBlocklisted } = require('./categoryLookup');
const { manualBlockedSites } = require('./manualSites');
const { blockedSites } = require('./blockedSites');
const { stillOpen } = require('./siteAccess');
const { siteRule, districtBlock } = require('./siteRules');
const policyLevels = require('./policyLevels');
const { syncTestStudents, isOn } = require('./dryRun');
const { locationOf } = require('./studentLocation');
const { normalizeSite, withParents } = require('./siteSuggest');

const KEEP_DAYS   = 400;
const MAX_COMPARE = 20_000;
const LIST_MS     = 30_000;
const PAGE_SIZE   = 100;
const SOURCES     = ['chrome', 'network', 'mac'];

const fail = (status, message) => Object.assign(new Error(message), { status });
const inList = (host, list = []) => list.some((d) => {
  const domain = String(d).toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
});

// A Chrome urlFilter (declarativeNetRequest) as a regular expression.
const filters = new Map();
function matchesFilter(url, pattern) {
  if (!filters.has(pattern)) {
    if (filters.size > 5000) filters.clear();
    let p = String(pattern), start = '', end = '';
    if (p.startsWith('||')) { start = '^[a-z][a-z0-9+.-]*://([^/?#]*\\.)?'; p = p.slice(2); }
    else if (p.startsWith('|')) { start = '^'; p = p.slice(1); }
    if (p.endsWith('|')) { end = '$'; p = p.slice(0, -1); }
    const body = p.replace(/\*+/g, '*').replace(/[.+?${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\^/g, '(?:[^a-z0-9_.%-]|$)');
    filters.set(pattern, new RegExp(start + body + end, 'i'));
  }
  return filters.get(pattern).test(url);
}

const PRIVATE_IP = /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/i;

// Sites the extension blocks because of their category: ones categorized by
// hand or blocked in Site Review. The downloaded lists only work through DNS.
const lists = new Map();
function chromeSites(categories = []) {
  const key = [...categories].sort().join();
  const known = lists.get(key);
  if (known && Date.now() - known.at < LIST_MS) return known.value;
  if (lists.size > 200) lists.clear();
  const value = Promise.all([manualBlockedSites, blockedSites].map(list => list(categories)))
    .then(all => new Set(all.flat()));
  lists.set(key, { at: Date.now(), value });
  value.catch(() => lists.delete(key));
  return value;
}
const LOOKUP = { chromeSites, isBlocklisted, category: getCategoryForDomain };

// The same order as buildRules() in chrome-extension/src/lib/rules.js, and then
// the downloaded lists, which Chrome asks about as a page opens (mayOpen).
async function chromeReason(url, host, policy, allowed, lookup) {
  if (policy.mode !== 'standard') return null;
  const rules = policy.resolvedUrlRules || [];
  if (policy.closest) {
    const pages = rules.filter(r => matchesFilter(url, r.pattern)).sort((a, b) => b.priority - a.priority);
    if (pages[0]?.rule_type === 'deny') return 'url_rule';
    if (pages.length) return pages.some(r => r.district && r.rule_type !== 'deny') ? null : districtBlock(host, policy, lookup);
  }
  if (rules.some(r => r.rule_type !== 'deny' && matchesFilter(url, r.pattern))) return null;
  if (rules.some(r => r.rule_type === 'deny' && matchesFilter(url, r.pattern))) return 'url_rule';
  const allowOnly = policy.defaultAction === 'block' ? 'default_deny' : null;
  const ip = host.replace(/^\[|\]$/g, '');
  if (net.isIP(ip)) return PRIVATE_IP.test(ip) ? null : policy.block_direct_ip ? 'direct_ip' : allowOnly;
  const rule = siteRule(host, policy);
  if (rule === 'allow') return districtBlock(host, policy, lookup);
  if (rule === 'deny') return 'deny_list';
  if (allowOnly) return allowOnly;
  const sites = await lookup.chromeSites(policy.blockedCategories);
  const site = withParents(host).find(d => sites.has(d));
  if (site) return `category:${await lookup.category(site) || 'other'}`;
  if (inList(host, allowed)) return null;
  if (await lookup.isBlocklisted(host, policy.blocklistIds)) return 'blocklist';
  const category = await lookup.category(host);
  return category && (policy.blockedCategories || []).includes(category) ? `category:${category}` : null;
}

// The same order as resolveQuery() in dns-engine/src/resolver.js.
async function networkReason(host, policy, allowed, lookup) {
  if (net.isIP(host.replace(/^\[|\]$/g, ''))) return null; // no DNS lookup to block
  if (policy.mode === 'open' || inList(host, allowed)) return null;
  const rule = siteRule(host, policy);
  if (rule === 'allow') return districtBlock(host, policy, lookup);
  if (rule === 'deny') return 'deny_list';
  if (policy.defaultAction === 'block') return 'default_deny';
  if (await lookup.isBlocklisted(host, policy.blocklistIds)) return 'blocklist';
  const category = await lookup.category(host);
  return category && (policy.blockedCategories || []).includes(category) ? `category:${category}` : null;
}

// Who blocks it: a policy's id, or one of these.
const BLOCKLISTS = 'blocklists'; // on for every device, whatever its policy
const NO_POLICY  = 'none';       // no policy chosen, so only the always-blocked categories
const blocker = (reason, policyId) => (reason === 'blocklist' ? BLOCKLISTS : policyId || NO_POLICY);

// { reason, scope, policies } or null. policies lists everything that blocks it,
// while reason is the first, since Chrome stops a page before the network does.
// scope 'school' means only the network blocks it, so it would open at home.
async function wouldBlock(address, { policy, network, allowed }, lookup = LOOKUP) {
  let url;
  try { url = new URL(address); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const inChrome = await chromeReason(url.href, host, policy, allowed, lookup);
  // Sites opened by an unblock request open on the network too.
  // What the district allows is one of the levels when policies inherit.
  const onNetwork = await networkReason(host, network, [...(network?.closest ? [] : allowed), ...stillOpen(policy.siteAccess), ...stillOpen(network?.siteAccess)], lookup);
  if (!inChrome && !onNetwork) return null;
  const policies = [inChrome && blocker(inChrome, await policyLevels.decidedBy(policy, inChrome, host)), onNetwork && blocker(onNetwork, await policyLevels.decidedBy(network, onNetwork, host))].filter(Boolean);
  return { reason: inChrome || onNetwork, scope: inChrome ? 'anywhere' : 'school', policies: [...new Set(policies)].sort() };
}

let shared = { at: 0, value: null };
function sharedRules() {
  if (Date.now() - shared.at < 5000) return shared.value;
  const value = Promise.all([resolveNetworkPolicy(), query('SELECT domain FROM allowlist_overrides')])
    .then(([network, { rows }]) => ({ network, allowed: rows.map(r => r.domain) }));
  shared = { at: Date.now(), value };
  value.catch(() => { shared.at = 0; });
  return value;
}

// The network filter's policy for a device's address.
const networks = new Map();
function networkAt(ip) {
  const known = networks.get(ip);
  if (known && Date.now() - known.at < 5000) return known.value;
  if (networks.size > 2000) networks.clear();
  const value = resolveNetworkPolicy(net.isIP(String(ip || '')) ? ip : null);
  networks.set(ip, { at: Date.now(), value });
  value.catch(() => networks.delete(ip));
  return value;
}

// Lessons, Penalty Box and tests still apply in Chrome, so there is nothing to
// compare while a student is in one.
async function checkVisit(studentId, url, ip) {
  const policy = await resolvePolicy(studentId, await locationOf(ip));
  if (['lesson', 'penalty_box', 'lockdown'].includes(policy.mode)) return null;
  const [rules, network] = await Promise.all([sharedRules(), networkAt(ip)]);
  return wouldBlock(url, { policy, ...rules, network });
}

// What a teacher set for the class that is going on.
async function closedInClass(host, policy, lookup) {
  if (policy.mode === 'lesson') return !inList(host, policy.resolvedAllowDomains) && !inList(host, policy.lessonSchoolBlocked);
  if (!['standard', 'open'].includes(policy.mode)) return false;
  if (inList(host, policy.lessonAllowDomains)) return false; // the teacher let it through
  return inList(host, policy.lessonDenyDomains)
    || (!!policy.lessonBlockedCategories?.length && policy.lessonBlockedCategories.includes(await lookup.category(host)));
}

// A class that only allows some sites: the school's own rules, which still close
// a part of a listed site, such as games.site.com when the teacher lists site.com.
const schoolRules = (policy) => {
  if (policy.mode !== 'lesson') return policy;
  return {
    ...policy, mode: policy.schoolOpen ? 'open' : 'standard', resolvedAllowDomains: policy.schoolAllowDomains || [],
    resolvedUrlRules: (policy.resolvedUrlRules || []).filter(r => r.rule_type === 'deny'),
  };
};

// { byTeacher, reason }: reason is null when nothing blocks the page in Chrome.
async function chromeBlocks(studentId, address, ip, { school = true, place = null } = {}) {
  const { href, hostname } = new URL(address);
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const [policy, { allowed }] = await Promise.all([Promise.resolve(place || locationOf(ip)).then(at => resolvePolicy(studentId, at)), sharedRules()]);
  if (await closedInClass(host, policy, LOOKUP)) return { byTeacher: true, reason: 'lesson_mode' };
  return { byTeacher: false, reason: school ? await chromeReason(href, host, schoolRules(policy), allowed, LOOKUP) : null };
}

// The same for a policy that isn't a student's (staffFilter.js).
async function reasonUnder(policy, address) {
  const { href, hostname } = new URL(address);
  const { allowed } = await sharedRules();
  return chromeReason(href, hostname.toLowerCase().replace(/\.$/, ''), policy, allowed, LOOKUP);
}

// Which rule made Chrome stop a page, for the history. null if the policy
// changed since.
const whyChromeBlocked = async (...args) => (await chromeBlocks(...args)).reason;

// A student's Chrome asks this as a page starts to open: the lists are far too
// long to download. seconds: how long it may go without asking again.
const REMEMBER_OPEN_S = 300;
async function mayOpen(studentId, address, ip) {
  // A person started the class, so its filter also works in Passive Mode.
  const passive = await isOn(studentId);
  const { byTeacher, reason } = await chromeBlocks(studentId, address, ip, { school: !passive });
  return { blocked: !!reason, ...(byTeacher && { byTeacher }), seconds: reason || passive ? 0 : REMEMBER_OPEN_S };
}

// ---------------------------------------------------------------------------
// Recording. Called where history is saved, so a standby's visits and lookups
// are counted on the primary like the rest. Never throws: the history is
// already saved, and retrying would save it twice.
// ---------------------------------------------------------------------------
async function add(source, entries) {
  const totals = new Map();
  for (const { at, host, reason, scope, policies = '', tried = 0, opened = 0 } of entries) {
    const time = new Date(Number(at) || Date.now());
    const key = JSON.stringify([time.toISOString().slice(0, 10), host.slice(0, 253), reason, scope, policies]);
    const sum = totals.get(key) || { tried: 0, opened: 0, last: time };
    sum.tried += tried;
    sum.opened += opened;
    if (time > sum.last) sum.last = time;
    totals.set(key, sum);
  }
  if (!totals.size) return;
  // In a fixed order, so two servers' batches can't wait on each other.
  const rows = [...totals].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, sum]) => [...JSON.parse(key), sum]);
  await query(
    `INSERT INTO passive_results AS p (day, source, host, reason, scope, policies, tried, opened, last_seen_at)
     SELECT day, $1, host, reason, scope, policies, tried, opened, last
     FROM unnest($2::date[], $3::text[], $4::text[], $5::text[], $6::text[], $7::int[], $8::int[], $9::timestamptz[])
       AS t(day, host, reason, scope, policies, tried, opened, last)
     ON CONFLICT (day, source, host, reason, scope, policies) DO UPDATE SET
       tried = p.tried + EXCLUDED.tried, opened = p.opened + EXCLUDED.opened,
       last_seen_at = GREATEST(p.last_seen_at, EXCLUDED.last_seen_at)`,
    [source, ...[0, 1, 2, 3, 4].map(i => rows.map(r => r[i])), ...['tried', 'opened', 'last'].map(k => rows.map(r => r[5][k]))]);
}

const quietly = (work) => work.catch(err => console.error('[passive-mode]', err.message));

// Records from the classguard:tab-events stream.
async function recordVisits(records) {
  await quietly(add('chrome', records.filter(r => r.would_block).flatMap((r) => {
    let host;
    try { host = new URL(r.url).hostname.replace(/^www\./, ''); } catch { return []; }
    return [{ at: r.ts, host, reason: r.would_block, scope: r.would_scope, policies: r.would_policies, [r.event === 'attempt' ? 'tried' : 'opened']: 1 }];
  })));
}

// Started by a person, or not a decision about the site.
const NOT_FILTERING = ['lesson_mode', 'penalty_box', 'lockdown', 'private_relay', 'safety_check_unavailable'];

// Records from the classguard:dns-log stream.
async function recordLookups(records) {
  const wanted = records.filter(r => r.dryRun === 'true' && r.domain && r.blockReason && !NOT_FILTERING.includes(r.blockReason));
  const entry = scope => r => ({
    at: r.timestamp, host: r.domain.replace(/^www\./, ''), reason: r.blockReason, scope, tried: 1,
    // Empty from a DNS engine that hasn't been updated yet.
    policies: r.blockReason === 'blocklist' ? BLOCKLISTS : r.wouldPolicyId || '',
  });
  await quietly(add('network', wanted.filter(r => r.via !== 'mac').map(entry('school'))));
  await quietly(add('mac', wanted.filter(r => r.via === 'mac').map(entry('anywhere'))));
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------
const LABELS = {
  url_rule: 'Blocked web address', deny_list: 'Blocked site', direct_ip: 'Address made of numbers',
  blocklist: 'Blocklist', default_deny: 'Not on the allow list',
};
async function labeller() {
  const { rows } = await query('SELECT slug, name FROM website_categories');
  const names = new Map(rows.map(r => [r.slug, r.name]));
  return reason => LABELS[reason] || (reason.startsWith('category:') ? names.get(reason.slice(9)) || 'Category' : reason);
}

const NO_POLICY_NAMES = { [BLOCKLISTS]: 'Blocklists (every device)', [NO_POLICY]: 'No policy (always-blocked categories)' };
async function policyNames() {
  const { rows } = await query('SELECT id, name, is_network_policy FROM policies');
  const names = new Map(rows.map(r => [r.id, r.is_network_policy ? `${r.name} (All School Networks)` : r.name]));
  return id => NO_POLICY_NAMES[id] || names.get(id) || 'Deleted policy';
}

const cleanDays = v => Math.min(Math.max(parseInt(v, 10) || 30, 1), KEEP_DAYS);

// Results from before 0.56.2, when policies started being recorded.
const UNKNOWN = 'unknown';
const NOT_RECORDED = 'Not recorded';

// How often a site was tried. An extension that hasn't updated yet only reports
// the pages that opened.
const TRIED = 'GREATEST(SUM(tried), SUM(opened))::int';

async function list({ source = 'chrome', days, search = '', policy = '', stopped = false, page = 1, limit = PAGE_SIZE }) {
  if (!SOURCES.includes(source)) throw fail(400, 'Choose pages, network or Macs');
  const values = [source, cleanDays(days), String(search).trim().toLowerCase(), String(policy)];
  const sites = `
    SELECT host, ${TRIED} AS tried, SUM(opened)::int AS opened, MAX(last_seen_at) AS last_seen_at,
           array_agg(DISTINCT reason) AS reasons, array_agg(DISTINCT policies) AS policies, BOOL_OR(scope = 'anywhere') AS anywhere
    FROM passive_results
    WHERE source = $1 AND day > CURRENT_DATE - $2::int AND ($3 = '' OR strpos(host, $3) > 0)
      AND ($4 = '' OR $4 = ANY(string_to_array(policies, ',')) OR ($4 = '${UNKNOWN}' AND policies = ''))
    GROUP BY host ${stopped ? 'HAVING SUM(opened) = 0' : ''}`;
  const from = (Math.max(parseInt(page, 10) || 1, 1) - 1) * limit;
  const [{ rows }, { rows: [total] }, { rows: found }, label, nameOf] = await Promise.all([
    query(`${sites} ORDER BY tried DESC, host LIMIT ${Number(limit)} OFFSET ${from}`, values),
    query(`SELECT COUNT(*)::int AS sites, COALESCE(SUM(tried), 0)::int AS tried, COALESCE(SUM(opened), 0)::int AS opened FROM (${sites}) s`, values),
    query('SELECT DISTINCT policies FROM passive_results WHERE source = $1 AND day > CURRENT_DATE - $2::int', values.slice(0, 2)),
    labeller(),
    policyNames(),
  ]);
  const split = lists => [...new Set(lists.flatMap(p => p.split(',')).filter(Boolean))];
  const byName = (a, b) => a.name.localeCompare(b.name);
  return {
    results: rows.map(({ reasons, policies, ...r }) => ({
      ...r, reasons: [...new Set(reasons.map(label))], policies: [...new Set(split(policies).map(nameOf))].sort(),
    })),
    // What these results can be narrowed to.
    policies: [
      ...split(found.map(r => r.policies)).map(id => ({ id, name: nameOf(id) })).sort(byName),
      ...(found.some(r => !r.policies) ? [{ id: UNKNOWN, name: NOT_RECORDED }] : []),
    ],
    total, pageSize: PAGE_SIZE,
  };
}

// The first three columns match GoGuardian's "top blocked websites" export.
async function csv({ source, days, policy }) {
  const { results } = await list({ source, days, policy, limit: 50_000 });
  // A site name is typed by a student, and a spreadsheet would run "=...".
  const cell = v => `"${noFormula(v).replace(/"/g, '""')}"`;
  const pages = source === 'chrome';
  return [
    ['#', 'URL', 'Block count', ...(pages ? ['Opened', 'Where'] : []), 'Reason', 'Blocked by'],
    ...results.map((r, i) => [i + 1, r.host, r.tried, ...(pages ? [r.opened, r.anywhere ? 'School and home' : 'School network only'] : []), r.reasons.join(', '), r.policies.join(', ') || NOT_RECORDED]),
  ].map(row => row.map(cell).join(',')).join('\r\n');
}

const policies = () => query(
  `SELECT id, name FROM policies WHERE NOT COALESCE(is_network_policy, false)
   ORDER BY id::text = (SELECT value FROM settings WHERE key = 'default_policy_id') DESC NULLS LAST, name`).then(r => r.rows);

// sites: [{ site, count }] from another filter's export of blocked sites.
// Checked against the rules as they are now, for students with this policy.
async function compare({ sites, policyId, days }) {
  if (!Array.isArray(sites) || !sites.length) throw fail(400, 'The list has no sites in it');
  if (sites.length > MAX_COMPARE) throw fail(400, `A list can have up to ${MAX_COMPARE.toLocaleString('en-US')} sites`);
  const { rows: [row] } = await query('SELECT * FROM policies WHERE id::text = $1', [String(policyId || '')]);
  if (!row) throw fail(400, 'Choose a policy');

  const merged = new Map();
  let invalid = 0;
  for (const s of sites) {
    const raw = String(s?.site ?? '').trim().slice(0, 2000);
    const { host } = normalizeSite(raw);
    if (!host) { invalid++; continue; }
    const path = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^[^/?#]*/, '').replace(/^\/$/, '');
    const name = host + path;
    const known = merged.get(name) || { site: name, host, count: 0 };
    known.count += Math.max(0, Math.trunc(Number(s?.count)) || 0);
    merged.set(name, known);
  }

  const rules = { policy: await policyLevels.isOn() ? await policyLevels.policyAlone(row.id) : await buildResolvedPolicy(row), ...await sharedRules() };
  const [label, nameOf] = await Promise.all([labeller(), policyNames()]);
  const both = [], onlyTheirs = [];
  const all = [...merged.values()].sort((a, b) => b.count - a.count || a.site.localeCompare(b.site));
  for (let i = 0; i < all.length; i += 200) {
    await Promise.all(all.slice(i, i + 200).map(async (entry) => {
      const hit = await wouldBlock(`https://${entry.site}`, rules);
      if (hit) Object.assign(entry, { reason: label(hit.reason), scope: hit.scope, policies: hit.policies.map(nameOf) });
      else {
        const category = await getCategoryForDomain(entry.host);
        entry.category = category ? label(`category:${category}`) : null;
      }
    }));
  }
  for (const { host: _host, ...entry } of all) (entry.reason ? both : onlyTheirs).push(entry);

  // Students opened these, so the other filter let them through.
  const theirs = new Set(all.map(e => e.host));
  const { results } = await list({ source: 'chrome', days, limit: 50_000 });
  const onlyOurs = results.filter(r => r.opened > 0 && !withParents(r.host).some(d => theirs.has(d)))
    .sort((a, b) => b.opened - a.opened || a.host.localeCompare(b.host))
    .map(r => ({ site: r.host, count: r.opened, reason: r.reasons.join(', '), policies: r.policies, scope: r.anywhere ? 'anywhere' : 'school' }));
  return { both, only_theirs: onlyTheirs, only_ours: onlyOurs, invalid };
}

// ---------------------------------------------------------------------------
// Test classes: their students get real blocking while the rest stay passive.
// ---------------------------------------------------------------------------
const CLASS_COLUMNS = `c.id, c.name, t.full_name AS teacher,
  (SELECT COUNT(*)::int FROM class_members m WHERE m.class_id = c.id) AS students`;

const testClasses = () => query(
  `SELECT ${CLASS_COLUMNS} FROM passive_test_classes p JOIN classes c ON c.id = p.class_id AND c.is_active
   LEFT JOIN users t ON t.id = c.teacher_id ORDER BY c.name, c.id`).then(r => r.rows);

const findClasses = search => query(
  `SELECT ${CLASS_COLUMNS} FROM classes c LEFT JOIN users t ON t.id = c.teacher_id
   WHERE c.is_active AND NOT EXISTS (SELECT 1 FROM passive_test_classes p WHERE p.class_id = c.id)
     AND (strpos(lower(c.name), $1) > 0 OR strpos(lower(COALESCE(t.full_name, '')), $1) > 0)
   ORDER BY c.name, c.id LIMIT 20`, [String(search || '').trim().toLowerCase()]).then(r => r.rows);

async function setTestClass(classId, testing, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(classId)) throw fail(404, 'That class no longer exists');
  const { rowCount } = testing
    ? await query(
      `INSERT INTO passive_test_classes (class_id, added_by) SELECT id, $2 FROM classes WHERE id = $1 AND is_active
       ON CONFLICT (class_id) DO UPDATE SET class_id = EXCLUDED.class_id`, [classId, userId])
    : await query('DELETE FROM passive_test_classes WHERE class_id = $1', [classId]);
  if (testing && !rowCount) throw fail(404, 'That class no longer exists');
  await query(
    `INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, 'passive_mode_class', 'class', $2)`,
    [userId, JSON.stringify({ class_id: classId, blocking: testing })]);
  await syncTestStudents();
  return testClasses();
}

const clear = () => query('DELETE FROM passive_results');
const prune = () => query('DELETE FROM passive_results WHERE day < CURRENT_DATE - $1::int', [KEEP_DAYS]);

module.exports = { chromeReason, reasonUnder, networkReason, matchesFilter, wouldBlock, checkVisit, whyChromeBlocked, mayOpen, recordVisits, recordLookups, list, csv, policies, compare, testClasses, findClasses, setTestClass, clear, prune };
