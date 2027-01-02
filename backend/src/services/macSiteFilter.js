// Which sites the ClassHawk app lets a Mac connect to, in any app.
//
// The Mac only knows the name of a site, not the page. It asks here about each
// name and keeps the answer for a while. The rules are the ones the student's
// Chrome extension follows, plus the blocklists the DNS filter uses.
//
// Rules that only allow listed sites (Focus, penalty box, tests, allow-only
// policies) go for browsers alone: an app such as Word connects to many sites
// nobody would list. Chrome is left to the extension, which can tell a page
// from the parts it is made of.
//
// On a staff member's Mac, their staff policy counts (staffFilter.js). Nothing about
// it is saved except how many sites were blocked that day.
const crypto = require('crypto');
const { query } = require('../db');
const redis = require('../redis');
const siteMove = require('./siteMove');
const { assignedUser } = require('./macAppUse');
const { includesNeverLocked } = require('./neverLocked');
const { resolvePolicy } = require('./policyResolver');
const { getCategoryForDomain, isBlocklisted } = require('./categoryLookup');
const { notify } = require('./macControl');
const { isOn } = require('./dryRun');
const { siteRule, districtBlock } = require('./siteRules');
const policyLevels = require('./policyLevels');
const { locationOf } = require('./studentLocation');
const staffFilter = require('./staffFilter');

const KEEP_ALLOWED_S = 300;
const KEEP_BLOCKED_S = 60;
const CONTEXT_MS     = 5_000;
const LOG_EVERY_S    = 300;
const SCRAMBLE       = crypto.randomBytes(16).toString('hex');

// By the ID each app is signed with. Also covers their helpers (….helper).
const OTHER_BROWSERS = [
  'com.apple.safari', 'com.apple.safaritechnologypreview', 'org.mozilla.', 'com.microsoft.edgemac', 'com.brave.browser',
  'com.operasoftware.', 'com.vivaldi.vivaldi', 'company.thebrowser.', 'com.duckduckgo.macos.browser', 'org.chromium.chromium',
  'org.torproject.', 'app.zen-browser.', 'com.kagi.', 'net.waterfox.', 'io.gitlab.librewolf', 'ai.perplexity.', 'com.openai.atlas',
];
const isOtherBrowser = (app) => !!app && OTHER_BROWSERS.some(id => app.toLowerCase().startsWith(id));

// iCloud Private Relay hides every site name from the filter. Apple says to block
// these so that Safari goes without it.
const PRIVATE_RELAY = ['mask.icloud.com', 'mask-h2.icloud.com'];

const SIGN_IN = ['accounts.google.com', 'oauth2.googleapis.com'];

const inList = (host, list = []) => list.some(d => {
  const domain = String(d).toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
});

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return null; } };

// A site name as sent by a Mac, or null. Bare IP addresses have no name to check.
function cleanHost(value) {
  const host = String(value || '').toLowerCase().replace(/\.$/, '');
  return host.length <= 253 && /^(?!-)[a-z0-9_-]+(\.[a-z0-9_-]+)*\.(?!\d+$)[a-z0-9-]+$/.test(host) ? host : null;
}

// Returns why the site is blocked, or null. `lookup` reads the shared lists.
// allowed: the District Allow List, and always: the part that also opens in classes
// that limit websites, in the Penalty Box and in tests.
async function blockReason(host, app, { policy, allowed, always = allowed }, lookup) {
  const limited = !['standard', 'open'].includes(policy.mode) || !!policy.lessonDenyDomains;
  // When policies inherit, a lower level can block what the whole district opens.
  const open = inList(host, limited ? always : allowed) && !(policy.closest && siteRule(host, policy) === 'deny');
  if (open || (policy.mode === 'open' && !policy.lessonDenyDomains)) return null;
  if (inList(host, PRIVATE_RELAY)) return 'private_relay';
  if (policy.mode === 'standard' && await lookup.hasOverride(host)) return null;
  const letThrough = policy.lessonDenyDomains && inList(host, policy.lessonAllowDomains);
  if (!letThrough && inList(host, policy.lessonDenyDomains)) return 'lesson_mode';
  if (!letThrough && policy.lessonBlockedCategories?.length && policy.lessonBlockedCategories.includes(await lookup.category(host))) return 'lesson_mode';
  const listedOnly = policy.mode === 'lesson' ? 'lesson_mode'
    : policy.mode !== 'standard' ? policy.mode
    : policy.defaultAction === 'block' ? 'default_deny' : null;
  if (policy.mode === 'lesson') {
    // A listed site still has to pass the school's own rules below.
    if (isOtherBrowser(app) && !inList(host, [...SIGN_IN, ...policy.resolvedAllowDomains])) return listedOnly;
    if (inList(host, policy.lessonSchoolBlocked)) return 'deny_list';
  } else if (listedOnly && isOtherBrowser(app)) {
    // Like the extension: the penalty box and tests ignore the policy's own list.
    const listed = policy.mode === 'penalty_box' ? policy.penaltyAllowDomains
      : policy.mode === 'lockdown' ? [hostOf(policy.lockdownTargetUrl)].filter(Boolean)
      : policy.resolvedAllowDomains;
    if (!inList(host, [...SIGN_IN, ...(listed || [])])) return listedOnly;
    if (!policy.closest || policy.mode !== 'standard') return null;
  }
  if (policy.mode === 'open' || (!policy.closest && inList(host, allowed))) return null;
  const rule = siteRule(host, policy.mode === 'lesson' ? { ...policy, resolvedAllowDomains: policy.schoolAllowDomains } : policy);
  if (rule === 'allow') return districtBlock(host, policy, lookup);
  if (rule === 'deny') return 'deny_list';
  if (await lookup.isBlocklisted(host, policy.blocklistIds)) return 'blocklist';
  const slug = await lookup.category(host);
  return slug && (policy.blockedCategories || []).includes(slug) ? `category:${slug}` : null;
}

const OFF = { on: false };

// A change in any of these makes the Mac forget its answers.
function revOf(userId, { policy, allowed, always, dryRun }) {
  const { mode, resolvedAllowDomains, resolvedDenyDomains, blockedCategories, defaultAction, lockdownTargetUrl, penaltyAllowDomains,
    lessonDenyDomains, lessonBlockedCategories, lessonAllowDomains, schoolAllowDomains, lessonSchoolBlocked, closest, blocklistIds, final } = policy;
  return crypto.createHash('sha256').update(JSON.stringify([
    userId, mode, resolvedAllowDomains, resolvedDenyDomains, blockedCategories, defaultAction, lockdownTargetUrl, penaltyAllowDomains, allowed, always, dryRun,
    lessonDenyDomains, lessonBlockedCategories, lessonAllowDomains, schoolAllowDomains, lessonSchoolBlocked, closest, blocklistIds, final,
  ])).digest('hex').slice(0, 16);
}

// A Mac with the app is the school's. The policy already holds the sites that are
// always allowed, and is open in Passive Mode or without a policy for staff.
async function staffContext(userId, ip) {
  const policy = await staffFilter.policyFor(userId, { ip, schoolDevice: true });
  if (policy.mode === 'open') return OFF;
  const context = { on: true, staff: true, policy, allowed: [], always: [], dryRun: false };
  return { ...context, rev: revOf(userId, context) };
}

async function loadContext(serial, ip) {
  const { rows: [mac] } = await query('SELECT never_cover FROM mac_app_devices WHERE serial_number = $1', [serial]);
  const user = await assignedUser(serial);
  if (!user || mac?.never_cover) return OFF;
  if (user.role !== 'student') return staffContext(user.id, ip);
  if (await includesNeverLocked([user.id])) return OFF;
  const [policy, { rows: overrides }, dryRun] = await Promise.all([
    locationOf(ip).then(place => resolvePolicy(user.id, place)), query('SELECT domain, in_lessons FROM allowlist_overrides ORDER BY domain'), isOn(user.id),
  ]);
  const context = { on: true, studentId: user.id, policy, allowed: overrides.map(r => r.domain), always: overrides.filter(r => r.in_lessons).map(r => r.domain), dryRun };
  context.rev = revOf(user.id, context);
  return context;
}

// A page can ask about dozens of names at once, so they share one look-up.
const contexts = new Map();
function contextOf(serial, ip) {
  const known = contexts.get(serial);
  if (known && Date.now() - known.at < CONTEXT_MS) return known.value;
  if (contexts.size > 5000) contexts.clear();
  const value = loadContext(serial, ip);
  contexts.set(serial, { at: Date.now(), value });
  value.catch(() => contexts.delete(serial));
  return value;
}

// Blocks show up with the DNS filter's, in the same reports. During
// passive mode, so does what would have been blocked.
async function record({ serial, host, reason, ip, studentId, policy, dryRun }) {
  if (!(await redis.set(`classguard:mac-site-block:${serial}:${host}`, 1, 'EX', LOG_EVERY_S, 'NX'))) return;
  const decidedBy = dryRun ? await policyLevels.decidedBy(policy, reason, host) : policy.id;
  const entry = {
    domain: host, action: dryRun ? 'dry_run_blocked' : 'blocked', sourceIp: ip.replace('::ffff:', ''), studentId, deviceId: '', policyId: policy.id || '',
    lessonSessionId: policy.lessonSessionId || '', blockReason: reason, cacheHit: 'false', dryRun: String(dryRun), wouldPolicyId: decidedBy || 'none', via: 'mac', timestamp: Date.now(),
  };
  await redis.xadd('classguard:dns-log', 'MAXLEN', '~', 2_000_000, '*', ...Object.entries(entry).flat());
}

// The name of the site someone tried to open in a browser other than Chrome, or null.
// Other apps connect in the background, and so do the parts of a page.
function openedSite(host, app, reason) {
  const site = host.replace(/^www\./, '');
  return isOtherBrowser(app) && /^(category:|deny_list)/.test(reason) && site.split('.').length === 2 ? site : null;
}

function explain(serial, host, app, reason, staff) {
  if (reason === 'lesson_mode' && isOtherBrowser(app)) return notify(serial, 'Your teacher has limited which sites are open right now.');
  const site = openedSite(host, app, reason);
  if (site) notify(serial, `${site} is blocked by your school.${staff ? ' To ask for it, open it in Chrome.' : ''}`);
}

// Adds one to the day for a staff member, without the name of the site. The same site
// again within a few minutes is the browser trying again. That is only remembered here
// in memory, scrambled, so that it is never written down. Chrome counts its own pages.
const counted = new Map();
async function countForStaff(serial, host, app, reason) {
  const site = openedSite(host, app, reason);
  if (!site) return;
  const key = crypto.createHash('sha256').update(`${SCRAMBLE}${serial} ${site}`).digest('base64');
  const now = Date.now();
  for (const [old, until] of counted) { if (until > now) break; counted.delete(old); }
  if (counted.has(key)) return;
  counted.set(key, now + LOG_EVERY_S * 1000);
  await staffFilter.addToDay();
}

// With no host, only says whether to filter. `rev` changes with the person's
// rules, which tells the Mac to forget its answers.
async function answer({ serial, host: name, app, ip, config }) {
  if (!name) {
    await query(
      `UPDATE mac_app_devices SET site_filter_seen_at = NOW() WHERE serial_number = $1
         AND (site_filter_seen_at IS NULL OR site_filter_seen_at < NOW() - INTERVAL '50 seconds')`, [serial]
    );
  }
  const context = config.site_filter ? await contextOf(serial, ip) : OFF;
  if (!context.on) return OFF;
  // Staff are often administrators of their own Mac.
  const base = { on: true, administrators: context.staff || config.gate_administrators, rev: context.rev };
  if (!name) return base;
  const host = cleanHost(name);
  if (!host || host === hostOf(config.server_url) || (await siteMove.names()).includes(host)) return { ...base, blocked: false, seconds: KEEP_ALLOWED_S };
  const reason = await blockReason(host, app, context, {
    hasOverride: async (h) => !!(await redis.exists(`classguard:override:${ip.replace('::ffff:', '')}:${h}`)),
    category: getCategoryForDomain,
    isBlocklisted,
  });
  if (reason) {
    if (!context.dryRun) explain(serial, host, app, reason, context.staff);
    (context.staff ? countForStaff(serial, host, app, reason) : record({ serial, host, reason, ip, ...context }))
      .catch(err => console.error('[mac-site-filter]', err.message));
  }
  const blocked = !!reason && !context.dryRun;
  return { ...base, blocked, seconds: blocked ? KEEP_BLOCKED_S : KEEP_ALLOWED_S };
}

module.exports = { answer, blockReason, cleanHost, isOtherBrowser };
