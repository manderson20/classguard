// Automatic check of websites nobody has categorized. The server says what to
// do in its reply to tab-event (see backend/src/services/siteReview.js).
import { apiFetch } from './api.js';

// Runs inside the page, so it can't use anything from outside itself. The
// page's text stays here: only the listed words that were found are returned,
// with the title and the names of the sites it links to.
export function inspectPage(terms) {
  const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const find = (text) => {
    const lower = text.toLowerCase();
    return terms.filter(t => lower.includes(t) && new RegExp(`(^|[^a-z0-9])${escape(t)}([^a-z0-9]|$)`).test(lower));
  };
  const meta = name => document.querySelector(`meta[name="${name}" i], meta[property="${name}" i]`)?.content || '';
  const headings = [...document.querySelectorAll('h1')].slice(0, 5).map(h => h.textContent).join(' ');
  const links = new Set();
  for (const el of document.querySelectorAll('a[href], iframe[src], script[src]')) {
    if (links.size >= 100) break;
    try {
      const { protocol, hostname } = new URL(el.href || el.src);
      if (/^https?:$/.test(protocol) && hostname !== location.hostname) links.add(hostname);
    } catch { /* not a web address */ }
  }
  return {
    title:    document.title.slice(0, 300),
    head:     find([document.title, meta('description'), meta('og:title'), headings].join(' ').slice(0, 5000)),
    body:     find((document.body?.innerText || '').slice(0, 100_000)),
    rating:   meta('rating').slice(0, 60),
    password: !!document.querySelector('input[type="password"]'),
    links:    [...links],
  };
}

const onSite = (url, host) => {
  try {
    const { hostname } = new URL(url);
    return hostname === host || hostname.endsWith(`.${host}`);
  } catch { return false; }
};

// Leaves the page, if the tab is still on that site and the student has no
// unblock code for it.
export async function leaveBlockedSite(tabId, host, reason = 'policy') {
  const { cg_overrides = [] } = await chrome.storage.local.get('cg_overrides');
  if (cg_overrides.some(o => new Date(o.expires_at).getTime() > Date.now() && onSite(`https://${host}`, o.domain))) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || !onSite(tab.url, host)) return;
  await chrome.tabs.update(tabId, {
    url: chrome.runtime.getURL(`/blocked.html?reason=${reason}&site=${encodeURIComponent(host)}`),
  }).catch(() => {}); // tab already closed
}

// reply: the server's answer to tab-event. capture(host, slug) takes the
// picture; onBlocked() downloads the new block list.
export async function handleSiteReply(tabId, reply, { capture, onBlocked }) {
  if (reply?.blockSite) return leaveBlockedSite(tabId, reply.blockSite.host, reply.blockSite.byTeacher ? 'lesson' : 'policy');
  if (reply?.screenshotSite) return photograph(tabId, reply.screenshotSite, capture);
  if (!reply?.checkSite) return;

  const { id, host, terms } = reply.checkSite;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || !onSite(tab.url, host)) return;
  const [run] = await chrome.scripting.executeScript({ target: { tabId }, func: inspectPage, args: [terms] });
  const answer = await apiFetch('/extension/site-check', { method: 'POST', body: { id, page: run?.result || {} } });
  if (answer?.action === 'block') {
    await leaveBlockedSite(tabId, host);
    await onBlocked();
  } else if (answer?.action === 'review') {
    await photograph(tabId, answer, capture);
  }
}

// Chrome can only take a picture of the tab on screen. If the student has
// moved on, the server asks again on the next visit.
async function photograph(tabId, { host, slug }, capture) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.active && onSite(tab.url, host)) await capture(host, slug);
}
