// Which sites the ClassGuard app lets a student's Mac connect to, in any app.
//
// The Mac only knows the name of a site, not the page. It asks here about each
// name and keeps the answer for a while. The rules are the ones the student's
// Chrome extension follows, plus the blocklists the DNS filter uses.
//
// Rules that only allow listed sites (Focus, penalty box, tests, allow-only
// policies) go for browsers alone: an app such as Word connects to many sites
// nobody would list. Chrome is left to the extension, which can tell a page
// from the parts it is made of.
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

const KEEP_ALLOWED_S = 300;
const KEEP_BLOCKED_S = 60;
const CONTEXT_MS     = 5_000;
const LOG_EVERY_S    = 300;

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

async function loadContext(serial, ip) {
  const { rows: [mac] } = await query('SELECT never_cover FROM mac_app_devices WHERE serial_number = $1', [serial]);
  const user = await assignedUser(serial);
  if (!user || user.role !== 'student' || mac?.never_cover || await includesNeverLocked([user.id])) return OFF;
  const [policy, { rows: overrides }, dryRun] = await Promise.all([
    locationOf(ip).then(place => resolvePolicy(user.id, place)), query('SELECT domain, in_lessons FROM allowlist_overrides ORDER BY domain'), isOn(user.id),
  ]);
  const context = { on: true, studentId: user.id, policy, allowed: overrides.map(r => r.domain), always: overrides.filter(r => r.in_lessons).map(r => r.domain), dryRun };
  const { mode, resolvedAllowDomains, resolvedDenyDomains, blockedCategories, defaultAction, lockdownTargetUrl, penaltyAllowDomains,
    lessonDenyDomains, lessonBlockedCategories, lessonAllowDomains, schoolAllowDomains, lessonSchoolBlocked, closest, blocklistIds, final } = policy;
  context.rev = crypto.createHash('sha256').update(JSON.stringify([
    user.id, mode, resolvedAllowDomains, resolvedDenyDomains, blockedCategories, defaultAction, lockdownTargetUrl, penaltyAllowDomains, context.allowed, context.always, context.dryRun,
    lessonDenyDomains, lessonBlockedCategories, lessonAllowDomains, schoolAllowDomains, lessonSchoolBlocked, closest, blocklistIds, final,
  ])).digest('hex').slice(0, 16);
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

function explain(serial, host, app, reason) {
  // Other apps connect in the background, where a message would only confuse.
  if (!isOtherBrowser(app)) return;
  if (reason === 'lesson_mode') return notify(serial, 'Your teacher has limited which sites are open right now.');
  if (/^(category:|deny_list)/.test(reason) && host.replace(/^www\./, '').split('.').length === 2) {
    notify(serial, `${host.replace(/^www\./, '')} is blocked by your school.`);
  }
}

// With no host, only says whether to filter. `rev` changes with the student's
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
  const base = { on: true, administrators: config.gate_administrators, rev: context.rev };
  if (!name) return base;
  const host = cleanHost(name);
  if (!host || host === hostOf(config.server_url) || (await siteMove.names()).includes(host)) return { ...base, blocked: false, seconds: KEEP_ALLOWED_S };
  const reason = await blockReason(host, app, context, {
    hasOverride: async (h) => !!(await redis.exists(`classguard:override:${ip.replace('::ffff:', '')}:${h}`)),
    category: getCategoryForDomain,
    isBlocklisted,
  });
  if (reason) {
    if (!context.dryRun) explain(serial, host, app, reason);
    record({ serial, host, reason, ip, ...context }).catch(err => console.error('[mac-site-filter]', err.message));
  }
  const blocked = !!reason && !context.dryRun;
  return { ...base, blocked, seconds: blocked ? KEEP_BLOCKED_S : KEEP_ALLOWED_S };
}

module.exports = { answer, blockReason, cleanHost, isOtherBrowser };
