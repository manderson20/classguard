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
import { apiFetch, getServerUrl } from './api.js';

const OPEN_KEY = 'cg_open_sites';
export const BLOCKED_KEY = 'cg_blocked_sites';
const MAX_BLOCKED = 300;
const MAX_OPEN = 1000;
const TIMEOUT_MS = 4000;

const under = (host, domain) => host === domain || host.endsWith(`.${domain}`);
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return null; } };
const applies = policy => policy?.mode === 'standard' && !policy.dryRun;

export async function blockedSites() {
  return (await chrome.storage.local.get(BLOCKED_KEY))[BLOCKED_KEY] || [];
}

export async function rememberBlocked(host) {
  const sites = await blockedSites();
  if (sites[0] === host) return;
  await chrome.storage.local.set({ [BLOCKED_KEY]: [host, ...sites.filter(s => s !== host)].slice(0, MAX_BLOCKED) });
}

// Returns whether the block came from here.
export async function forgetBlocked(host) {
  const sites = await blockedSites();
  const rest = sites.filter(s => !under(host, s));
  if (rest.length === sites.length) return false;
  await chrome.storage.local.set({ [BLOCKED_KEY]: rest });
  return true;
}

// Other rules may give other answers.
const rulesOf = p => JSON.stringify(p && [p.id, p.mode, p.dryRun, p.blockedCategories, p.resolvedAllowDomains, p.resolvedUrlRules]);
export async function forgetIfChanged(before, after) {
  if (rulesOf(before) === rulesOf(after)) return;
  await chrome.storage.session.remove(OPEN_KEY);
  await chrome.storage.local.remove(BLOCKED_KEY);
}

const asking = new Map();
function ask(host, url) {
  if (!asking.has(host)) {
    asking.set(host, apiFetch('/extension/may-open', { method: 'POST', body: { url: url.slice(0, 2000) }, signal: AbortSignal.timeout(TIMEOUT_MS) })
      .finally(() => asking.delete(host)));
  }
  return asking.get(host);
}

// Returns true if the site has to be blocked from now on.
async function isListed(host, url, policy) {
  const open = (await chrome.storage.session.get(OPEN_KEY))[OPEN_KEY] || {};
  // An allowed web address says nothing about the rest of its site.
  const remember = !(policy.resolvedUrlRules || []).some(r => r.rule_type !== 'deny');
  if (remember && open[host] > Date.now()) return false;
  const { blocked, seconds } = await ask(host, url);
  if (blocked) return true;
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
  if (!host || !applies(policy)) return;
  if ((policy.resolvedAllowDomains || []).some(d => under(host, d)) || host === hostOf(await getServerUrl())) return;
  if ((await blockedSites()).some(s => under(host, s))) return; // a rule already stops it
  const { cg_overrides = [] } = await chrome.storage.local.get('cg_overrides');
  if (cg_overrides.some(o => new Date(o.expires_at).getTime() > Date.now() && under(host, o.domain))) return;

  if (!(await isListed(host, url, policy))) return;
  await rememberBlocked(host);
  await onBlocked();
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || ![tab.pendingUrl, tab.url].some(u => hostOf(u) === host)) return; // already somewhere else
  await chrome.tabs.update(tabId, { url: `${chrome.runtime.getURL('/blocked.html')}?reason=policy#${url}` }).catch(() => {});
}
