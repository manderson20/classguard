// Blurs pictures that look like pornography. The picture is checked on this
// device (src/pages/image-checker.js) and is never sent to the server.
//
// Pictures show while they are being checked. Once one on the page is blurred,
// the rest of the page's pictures stay blurred until each one is cleared.
import { hostOf, isSkipped, isUnblurred, isVector } from '../lib/imageRules.js';
import { offerToAsk, removeOffer } from '../lib/askForPictures.js';

const COVER    = 'data-classguard-cover';
const MIN_SIDE = 80;  // smaller pictures are icons and buttons
const PARALLEL = 4;
const INPUT    = 224; // what the checker works with
const OTHERS   = 'video[poster], [style*="background-image"]';

const known = new WeakMap(); // element -> { src, state: 'waiting' | 'clear' | 'blurred' }
const queue = [];
let active = 0;
let on = false;
let unblurred = false; // this student sees every picture here, but screenshots don't
let suspicious = false;

function sourceOf(el) {
  if (el.tagName === 'IMG') return el.currentSrc || el.src;
  if (el.tagName === 'VIDEO') return el.poster;
  const found = /url\(\s*["']?(.+?)["']?\s*\)/.exec(el.style?.backgroundImage || '');
  return found ? found[1] : '';
}

const isLarge  = (w, h) => w >= MIN_SIDE && h >= MIN_SIDE;

function cover(el) {
  const { width, height } = el.getBoundingClientRect();
  el.setAttribute(COVER, Math.max(width, height) > 400 ? 'large' : 'small');
}
const uncover = el => el.removeAttribute(COVER);

// Only pictures near the visible part of the page are checked.
const nearby = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target, boundingClientRect: r } of entries) {
    if (!isIntersecting || !isLarge(r.width, r.height)) continue;
    nearby.unobserve(target);
    queue.push(target);
  }
  next();
}, { rootMargin: '400px' });

function consider(el) {
  if (!on) return;
  const src = sourceOf(el);
  if (known.get(el)?.src === src) return;
  if (!src || isVector(src) || (el.tagName === 'IMG' && !isLarge(el.naturalWidth, el.naturalHeight))) {
    known.delete(el);
    uncover(el);
    return;
  }
  known.set(el, { src, state: 'waiting' });
  if (suspicious) cover(el);
  nearby.unobserve(el); // so a picture that changed in place is looked at again
  nearby.observe(el);
}

// The picture as the checker needs it, when the page may read it. Otherwise
// the checker downloads it again from its address.
function pixels(el) {
  if (el.tagName !== 'IMG') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = INPUT;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, INPUT, INPUT);
    ctx.drawImage(el, 0, 0, INPUT, INPUT);
    return canvas.toDataURL('image/jpeg', 0.92);
  } catch { return null; } // from another site
}

async function check(el) {
  const entry = known.get(el);
  if (!on || !el.isConnected || entry?.state !== 'waiting') return;
  let url = null;
  try { url = new URL(entry.src, document.baseURI).href; } catch { /* not an address */ }
  const answer = await chrome.runtime.sendMessage({ type: 'CG_CHECK_IMAGE', url, data: pixels(el) }).catch(() => null);
  if (!on || known.get(el) !== entry) return; // turned off, or a different picture now
  if (answer?.explicit === true) {
    entry.state = 'blurred';
    cover(el);
    if (!suspicious) {
      suspicious = true;
      for (const other of candidates()) if (known.get(other)?.state === 'waiting') cover(other);
    }
  } else if (answer?.explicit === false) {
    entry.state = 'clear';
    uncover(el);
  }
  // No answer: it couldn't be checked, so it stays as it is.
}

function next() {
  while (active < PARALLEL && queue.length) {
    active++;
    check(queue.shift()).catch(() => {}).finally(() => { active--; next(); });
  }
}

const candidates = () => [...document.images, ...document.querySelectorAll(OTHERS)];

function scan() {
  if (!on || document.hidden) return;
  for (const el of document.images) if (el.complete) consider(el);
  for (const el of document.querySelectorAll(OTHERS)) consider(el);
}

// Before ClassGuard saves a screenshot: covers every picture that hasn't been
// cleared, so an explicit one isn't stored.
let forScreenshot = [];
async function coverForScreenshot(start) {
  for (const el of forScreenshot) {
    const state = known.get(el)?.state;
    if (state !== 'blurred' && !(suspicious && state === 'waiting')) uncover(el);
  }
  forScreenshot = [];
  if (!start || !(on || unblurred)) return;
  for (const el of candidates()) {
    const r = el.getBoundingClientRect();
    const src = sourceOf(el);
    const cleared = known.get(el)?.state === 'clear' && known.get(el).src === src;
    if (cleared || el.hasAttribute(COVER) || !src || isVector(src) || !isLarge(r.width, r.height)) continue;
    forScreenshot.push(el);
    cover(el);
  }
  // Two frames, so the cover is on screen. A tab in the background draws none.
  await Promise.race([
    new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))),
    new Promise(done => setTimeout(done, 300)),
  ]);
}

function apply(policy) {
  const top = location.ancestorOrigins?.length ? location.ancestorOrigins[location.ancestorOrigins.length - 1] : location.href;
  const rules = policy?.imageCheck;
  const checked = !!rules && !isSkipped(hostOf(top), rules.skip);
  unblurred = checked && isUnblurred(hostOf(top), rules);
  const wanted = checked && !unblurred;
  if (wanted === on) return;
  on = wanted;
  if (on) return scan();
  for (const el of document.querySelectorAll(`[${COVER}]`)) uncover(el);
  for (const el of candidates()) known.delete(el);
  suspicious = false;
  removeOffer();
}

chrome.storage.local.get('cg_policy').then(({ cg_policy }) => apply(cg_policy));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.cg_policy) apply(changes.cg_policy.newValue);
});
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (msg.type === 'CG_IMAGE_BLURRED' && on) offerToAsk();
  if (msg.type !== 'CG_COVER_IMAGES') return;
  coverForScreenshot(msg.on).then(() => respond({ ok: true }));
  return true;
});

// Fires for every picture that finishes loading, including ones added later.
document.addEventListener('load', (e) => {
  if (e.target?.tagName === 'IMG') consider(e.target);
}, true);
document.addEventListener('visibilitychange', scan);
setInterval(scan, 2000); // backgrounds and video covers have no load event
