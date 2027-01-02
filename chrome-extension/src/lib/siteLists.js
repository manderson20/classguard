// The downloaded blocklists and categories hold far more sites than Chrome can
// take as rules, so the server is asked about each site as it starts to open.
//
//   open sites    not asked about again for a few minutes (until Chrome closes)
//   blocked sites kept on the device and turned into rules (see rules.js), so
//                 the next try is stopped at once, also without the server
//
// Without an answer the page opens: a server that is down must not take the
// internet away from every student at home. The server gets another chance when
// the page has loaded (tab-event).
//
// Sites in a category a teacher blocks for one class are asked about too. They
// are kept apart, because those close whatever the school allows, and also
// while Passive Mode is on.
import { apiFetch, getServerOrigins } from './api.js';

const OPEN_KEY = 'cg_open_sites';
export const BLOCKED_KEY = 'cg_blocked_sites';
export const CLASS_KEY = 'cg_blocked_in_class';
const MAX_BLOCKED = 300;
const MAX_OPEN = 1000;
const TIMEOUT_MS = 4000;

const under = (host, domain) => host === domain || host.endsWith(`.${domain}`);
// The most exact address in the list that covers the site, as its length (0: none).
const exactness = (host, list) => Math.max(0, ...(list || []).filter(d => under(host, d)).map(d => d.length));
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return null; } };
const schoolApplies  = policy => ['standard', 'lesson'].includes(policy?.mode) && !policy.dryRun;
const teacherApplies = policy => policy?.mode !== 'lesson' && !!policy?.lessonBlockedCategories?.length;

const read = async key => (await chrome.storage.local.get(key))[key] || [];

// The remembered sites that this policy blocks.
export async function blockedSites(policy) {
  const [school, teacher] = await Promise.all([schoolApplies(policy) ? read(BLOCKED_KEY) : [], teacherApplies(policy) ? read(CLASS_KEY) : []]);
  return { school, teacher };
}

export async function rememberBlocked({ host, byTeacher }) {
  const key = byTeacher ? CLASS_KEY : BLOCKED_KEY;
  const sites = await read(key);
  if (sites[0] === host) return;
  await chrome.storage.local.set({ [key]: [host, ...sites.filter(s => s !== host)].slice(0, MAX_BLOCKED) });
}

// Returns whether the block came from here.
export async function forgetBlocked(host) {
  const sites = await read(BLOCKED_KEY);
  const rest = sites.filter(s => !under(host, s));
  if (rest.length === sites.length) return false;
  await chrome.storage.local.set({ [BLOCKED_KEY]: rest });
  return true;
}

// Other rules may give other answers.
const rulesOf = p => JSON.stringify(p && [p.id, p.mode, p.dryRun, p.blockedCategories, p.resolvedAllowDomains, p.resolvedUrlRules,
  p.blocklistIds, p.final, p.lessonSessionId, p.lessonBlockedCategories, p.lessonAllowDomains]);
export async function forgetIfChanged(before, after) {
  if (rulesOf(before) === rulesOf(after)) return;
  await chrome.storage.session.remove(OPEN_KEY);
  await chrome.storage.local.remove([BLOCKED_KEY, CLASS_KEY]);
}

const asking = new Map();
function ask(host, url, policy) {
  if (!asking.has(host)) {
    asking.set(host, apiFetch('/extension/may-open', { method: 'POST', body: { url: policy.staff ? `${new URL(url).origin}/` : url.slice(0, 2000) }, signal: AbortSignal.timeout(TIMEOUT_MS) })
      .finally(() => asking.delete(host)));
  }
  return asking.get(host);
}

// Returns the server's answer if the site has to be blocked from now on.
async function isListed(host, url, policy) {
  const open = (await chrome.storage.session.get(OPEN_KEY))[OPEN_KEY] || {};
  // An allowed web address says nothing about the rest of its site.
  const remember = !(policy.resolvedUrlRules || []).some(r => r.rule_type !== 'deny');
  if (remember && open[host] > Date.now()) return false;
  const { blocked, byTeacher, seconds } = await ask(host, url, policy);
  if (blocked) return { byTeacher };
  if (remember && seconds) {
    const now = Date.now();
    const latest = (await chrome.storage.session.get(OPEN_KEY))[OPEN_KEY] || {};
    const fresh = Object.entries(latest).filter(([, until]) => until > now).slice(-MAX_OPEN);
    await chrome.storage.session.set({ [OPEN_KEY]: { ...Object.fromEntries(fresh), [host]: now + seconds * 1000 } });
  }
  return false;
}

// Called as a page starts to open, and again where a redirect ended up.
// onBlocked() applies the rules again, now with this site in them.
export async function checkOpening({ tabId, url }, policy, onBlocked) {
  const host = hostOf(url);
  const on = list => (list || []).some(d => under(host, d));
  const teacher = teacherApplies(policy);
  if (!host || !(teacher || schoolApplies(policy))) return;
  // In a class that only allows some sites, a rule stops the rest already. What
  // the school always allows can only be closed by a teacher's categories.
  if (policy.mode === 'lesson' && !on(policy.resolvedAllowDomains)) return;
  // With policies that inherit, the District policy's lists close what a lower
  // level allows, so only what the district itself opens needs no question. It can
  // still close a part of such a site, which a lower level's page address could open.
  const districtOpens = policy.closest && exactness(host, policy.final.allow) > exactness(host, policy.final.deny);
  if (!teacher && (policy.closest ? districtOpens : on(policy.mode === 'lesson' ? policy.schoolAllowDomains : policy.resolvedAllowDomains))) return;
  if ((await getServerOrigins()).some(o => hostOf(o) === host)) return;
  const known = await blockedSites(policy);
  // A rule already stops it. An allowed web address can outrank that rule.
  const pages = policy.closest && (policy.resolvedUrlRules || []).some(r => r.rule_type !== 'deny');
  if (on(known.teacher) || (on(known.school) && !teacher && !pages)) return;
  const { cg_overrides = [] } = await chrome.storage.local.get('cg_overrides');
  const code = cg_overrides.some(o => new Date(o.expires_at).getTime() > Date.now() && under(host, o.domain));
  if (code && !teacher) return;

  const listed = await isListed(host, url, policy).catch((err) => {
    if (err.status !== 429) throw err; // no answer: it opens
    return { busy: true }; // too many sites at once (backend fairUse.js): wait, or that would be a way in
  });
  // A code opens what the school blocks, not what the teacher does for the class.
  if (!listed || (code && !listed.byTeacher && !listed.busy)) return;
  if (!listed.busy) {
    await rememberBlocked({ host, ...listed });
    await onBlocked();
  }
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || ![tab.pendingUrl, tab.url].some(u => hostOf(u) === host)) return; // already somewhere else
  await chrome.tabs.update(tabId, { url: `${chrome.runtime.getURL('/blocked.html')}?reason=${listed.busy ? 'wait' : listed.byTeacher ? 'lesson' : 'policy'}#${url}` }).catch(() => {});
}
