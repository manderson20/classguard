// Pages that were open before the rules changed.
//
// Chrome's rules only stop a page as it loads over the network. A page that was
// already open when a lesson or the Penalty Box started stays there, and a
// website saved for offline use or a data: address opens without the network.
// So after every change, and as each page opens, the address is checked against
// the same rules here. A website is covered, not closed: nothing on it is lost,
// and it comes back when it's allowed again.
import { currentRules } from './rules.js';

const ONLY_LISTED = 1; // the rule that sends everything else to the block page (see rules.js)
const LOCAL_PAGE = /\.(x?html?|svgz?|mht(ml)?|xml)([?#]|$)/i;
const blockPage = () => chrome.runtime.getURL('/blocked.html');
const lockPage  = () => chrome.runtime.getURL('/lock.html');

const under = (host, domain) => host === domain || host.endsWith(`.${domain}`);
const patterns = new Map();
const pattern = (source) => {
  if (!patterns.has(source)) {
    if (patterns.size > 5000) patterns.clear();
    let made = null;
    try { made = new RegExp(source, 'i'); } catch { /* only Chrome can read this one */ }
    patterns.set(source, made);
  }
  return patterns.get(source);
};

// Chrome's urlFilter: || a site, | an end, * anything, ^ a separator.
function filterSource(filter) {
  const start = filter.startsWith('||') ? '^[a-z-]+://([^/?#]+\\.)?' : filter.startsWith('|') ? '^' : '';
  let rest = filter.replace(/^\|\|?/, '');
  const end = rest.endsWith('|') ? '$' : '';
  if (end) rest = rest.slice(0, -1);
  return start + rest.replace(/[.+?${}()|[\]\\/]/g, '\\$&').replace(/\*/g, '.*').replace(/\^/g, '(?:[^\\w.%-]|$)') + end;
}

function applies({ condition: c }, url, host) {
  if (!c.resourceTypes?.includes('main_frame') || c.initiatorDomains) return false;
  if (c.requestDomains && !c.requestDomains.some(d => under(host, d))) return false;
  if (c.excludedRequestDomains?.some(d => under(host, d))) return false;
  const source = c.regexFilter || (c.urlFilter && filterSource(c.urlFilter));
  return !source || !!pattern(source)?.test(url);
}

const reasonOf = (rule) => {
  const to = rule?.action.redirect?.regexSubstitution || rule?.action.redirect?.extensionPath || '';
  return /\/blocked\.html\?reason=([a-z-]+)/.exec(to)?.[1] || null;
};

// Why this page would be blocked if it were opened now, or null.
export function blockedReason(address, rules) {
  const url = address.replace(/^(blob|filesystem):(?=https?:)/, '');
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(parsed.protocol)) {
    const isPage = parsed.protocol === 'data:' || parsed.protocol === 'blob:'
      || (parsed.protocol === 'file:' && LOCAL_PAGE.test(url));
    return isPage ? reasonOf(rules.find(r => r.id === ONLY_LISTED)) : null;
  }
  const host = parsed.hostname.replace(/\.$/, '');
  let winner = null;
  for (const rule of rules) {
    const allow = rule.action.type === 'allow';
    if (!allow && !reasonOf(rule)) continue;
    if (winner && (rule.priority < winner.priority || (rule.priority === winner.priority && !allow))) continue;
    if (applies(rule, url, host)) winner = rule;
  }
  return reasonOf(winner);
}

const reach = (tabId, message) => chrome.tabs.sendMessage(tabId, message).then(() => true, () => false);

// A page from before the extension was installed or updated can't be reached
// until it gets the script again.
async function reachAgain(tabId, message) {
  if (await reach(tabId, message)) return true;
  const added = await chrome.scripting.executeScript({ target: { tabId }, files: ['content-script.bundle.js'] }).catch(() => null);
  return !!added && reach(tabId, message);
}

// A covered video or game shouldn't be heard either.
async function quiet(tabId, on) {
  const key = `cg_quiet_${tabId}`;
  const ours = (await chrome.storage.session.get(key))[key];
  if (on === !!ours) return;
  if (on) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || tab.mutedInfo?.muted) return;
    await chrome.storage.session.set({ [key]: true });
  } else await chrome.storage.session.remove(key);
  await chrome.tabs.update(tabId, { muted: on }).catch(() => {});
}

// What the page itself asks as it opens (content-script.js).
export async function checkPage(tab) {
  const reason = blockedReason(tab.url, await currentRules());
  await quiet(tab.id, !!reason);
  return { reason };
}

// Pages that no script can be added to get the block page instead.
async function checkTab(tab, rules) {
  if (!tab.url || tab.discarded) return;
  const reason = blockedReason(tab.url, rules);
  if (/^(https?|blob:https?):/.test(tab.url)) {
    await quiet(tab.id, !!reason);
    const message = { type: 'CG_COVER', reason };
    if (!reason) { await reach(tab.id, message); return; }
    // One that is still loading asks for itself.
    if (await reach(tab.id, message) || tab.status === 'loading' || await reachAgain(tab.id, message)) return;
  }
  if (reason) await chrome.tabs.update(tab.id, { url: `${blockPage()}?reason=${reason}` }).catch(() => {});
}

export async function checkOpenPages() {
  const rules = await currentRules();
  await Promise.all((await chrome.tabs.query({})).map(tab => checkTab(tab, rules).catch(() => {})));
}

// Addresses like data: that no network rule and no content script sees.
export async function checkOpened({ tabId, frameId, url }) {
  if (frameId !== 0 || /^(https?|chrome|chrome-extension|about|devtools):/.test(url)) return;
  await checkTab({ id: tabId, url }, await currentRules());
}

// While a teacher has locked the screen. Each website shows the lock itself. In
// front of anything else, such as a new tab, one with the lock screen is opened.
let holding = Promise.resolve();
export function holdLock(openTab) {
  holding = holding.then(() => hold(openTab)).catch(() => {});
  return holding;
}
async function hold(openTab) {
  const { cg_locked: lock } = await chrome.storage.local.get('cg_locked');
  const tabs = await chrome.tabs.query({});
  const isLock = tab => (tab.pendingUrl || tab.url || '').startsWith(lockPage());
  if (!lock) {
    await Promise.all(tabs.filter(isLock).map(t => chrome.tabs.remove(t.id).catch(() => {})));
    return;
  }
  for (const tab of tabs.filter(t => t.active && !isLock(t))) {
    const website = /^https?:/.test(tab.url || '');
    if (website && (tab.status === 'loading' || await reachAgain(tab.id, { type: 'CG_LOCK_SCREEN', ...lock }))) continue;
    const open = tabs.find(t => isLock(t) && t.windowId === tab.windowId);
    if (open) await chrome.tabs.update(open.id, { active: true }).catch(() => {});
    else await openTab({ url: lockPage(), windowId: tab.windowId, active: true });
  }
}
