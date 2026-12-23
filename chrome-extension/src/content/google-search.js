// Hides the buttons and tabs for Google features this student's policy turns
// off, so there's nothing left on the page to click. Cosmetic only: the actual
// blocking is in lib/googleSearch.js. Selectors match link targets rather than
// Google's generated class names, which change constantly; the Lens camera
// button has no link, so it's matched by its (English) label.

const HIDE = {
  block_ai_mode: [
    'a[href*="udm=50"]', 'a[href^="/ai?"]', 'a[href="/ai"]',
    'a[href^="https://www.google.com/ai?"]', 'a[href="https://www.google.com/ai"]',
  ],
  block_google_lens: [
    'a[href*="lens.google.com"]', '[role="button"][aria-label="Search by image"]',
  ],
};

let styleEl = null;

function apply(policy) {
  const selectors = Object.keys(HIDE).filter(k => policy?.[k] === true).flatMap(k => HIDE[k]);
  if (!styleEl) {
    if (selectors.length === 0) return;
    styleEl = document.createElement('style');
    document.documentElement.appendChild(styleEl);
  }
  styleEl.textContent = selectors.length ? `${selectors.join(',')}{display:none!important}` : '';
}

chrome.storage.local.get('cg_policy').then(({ cg_policy }) => apply(cg_policy)).catch(() => {});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.cg_policy) apply(changes.cg_policy.newValue);
});
