// The service worker's part of the image check: passes pictures to the checker
// page and tells the server which site had one blurred. Only the site, the page
// address, a count and a score are sent, never the picture.
import { apiFetch } from './api.js';
import { hostOf, isSkipped, isUnblurred } from './imageRules.js';

const HITS_KEY   = 'cg_image_hits';
const SEND_AFTER = 4000; // so a page full of pictures is one report

let checker = null;
function openChecker() {
  checker ||= chrome.offscreen.createDocument({
    url: 'image-checker.html', reasons: ['BLOBS'], justification: 'Checks pictures for pornography on this device',
  }).catch(async (err) => {
    // Still open from before this service worker restarted
    const open = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }).catch(() => []);
    if (!open.length) { checker = null; throw err; }
  });
  return checker;
}

async function ask(msg) {
  await openChecker();
  return chrome.runtime.sendMessage(msg);
}

// policy is the cached one. Answers { explicit: true | false }, or {} when the
// picture couldn't be checked.
export async function checkImage({ url, data }, sender, policy) {
  const rules = policy?.imageCheck;
  const page  = sender.tab?.url;
  if (!rules || !page || isSkipped(hostOf(page), rules.skip) || isUnblurred(hostOf(page), rules)) return {};
  const answer = await ask({ target: 'image-checker', url, data }).catch(() => {
    checker = null; // it closes itself when idle, so open it again
    return ask({ target: 'image-checker', url, data });
  });
  if (typeof answer?.score !== 'number') return {};
  const explicit = answer.score >= rules.threshold;
  if (explicit) {
    await noteHit(page, answer.score);
    if (rules.canAsk) chrome.tabs.sendMessage(sender.tab.id, { type: 'CG_IMAGE_BLURRED' }, { frameId: 0 }).catch(() => {});
  }
  return { explicit };
}

// Kept in session storage, because Chrome can stop the service worker before
// the report goes out. One change at a time.
let chain = Promise.resolve();
const inTurn = fn => (chain = chain.then(fn, fn));

async function noteHit(page, score) {
  await inTurn(async () => {
    const { [HITS_KEY]: hits = {} } = await chrome.storage.session.get(HITS_KEY);
    const host = hostOf(page);
    const { origin, pathname } = new URL(page);
    const hit = hits[host] ||= { url: (origin + pathname).slice(0, 500), images: 0, score: 0 };
    hit.images += 1;
    hit.score = Math.max(hit.score, score);
    await chrome.storage.session.set({ [HITS_KEY]: hits });
  });
  setTimeout(sendHits, SEND_AFTER);
}

export function sendHits() {
  return inTurn(async () => {
    const { [HITS_KEY]: hits = {} } = await chrome.storage.session.get(HITS_KEY);
    for (const host of Object.keys(hits)) {
      try {
        await apiFetch('/extension/image-hit', { method: 'POST', body: hits[host] });
      } catch (err) {
        // The server refused it: don't repeat it. Anything else, such as being
        // offline or signed out, is tried again.
        if (!/→ 4(?!01)\d\d/.test(err.message)) continue;
      }
      delete hits[host];
    }
    await chrome.storage.session.set({ [HITS_KEY]: hits });
  });
}

// The student asks for the pictures on the site in this tab to be shown.
export async function askForPictures({ reason }, sender) {
  try {
    await apiFetch('/unblock-requests', { method: 'POST', body: { kind: 'pictures', domain: hostOf(sender.tab?.url), reason } });
    return { ok: true };
  } catch (err) {
    return { ok: false, asked: / → 409/.test(err.message) };
  }
}

// Runs capture() with every unchecked picture in the tab covered.
export async function withImagesCovered(tabId, policy, capture) {
  if (!policy?.imageCheck) return capture();
  const tell = on => chrome.tabs.sendMessage(tabId, { type: 'CG_COVER_IMAGES', on }).catch(() => {}); // page without the script
  await tell(true);
  try { return await capture(); } finally { tell(false); }
}
