// Google / Bing search controls: forced SafeSearch, plus the per-policy
// switches for AI Overviews, AI Mode and Google Lens.
//
// Google has no "off" parameter for its AI features, but it does put each one
// at its own address, so all of this works by rewriting search URLs:
//   • AI Overviews only appear on the default "All" results. udm=14 is the
//     "Web" results view, which never has them.
//   • AI Mode is udm=50 (or google.com/ai).
//   • Lens results are a handful of udm values plus lns_mode/vsrid.
// These are observed values, not a documented Google API. If Google changes
// them, this file is the only one that needs updating.
//
// Two layers share the values below:
//   • buildSearchRules()  — declarativeNetRequest rules; rewrite the request
//     before it leaves the browser. Covers the URLs Google itself generates.
//   • fixSearchUrl()      — run by the service worker after a navigation.
//     Catches what DNR can't: in-page (pushState) navigation, and hand-edited
//     URLs (udm=%350, udm=999...) that DNR's RE2 regexes can't rule out.

const WEB_VIEW = '14';

const AI_MODE_VIEWS = ['50', '57', '58']; // AI Mode, AI Mode experiences, Gemini-grouped Web Guide
const LENS_VIEWS    = ['24', '26', '37', '38', '44', '48', '51', '53', '61'];
const LENS_WITH_TEXT = '24';  // has an AI Overview on top...
const LENS_IMAGE     = '26';  // ...the image-only view of the same search doesn't

// Result tabs that don't carry an AI Overview. Anything not listed is treated
// as the default "All" view, so an unknown or made-up value can't be used to
// get the overview back.
const PLAIN_VIEWS = new Set([
  WEB_VIEW, 'web', '1', 'local', '2', 'imgs', '7', 'vids', '8', 'jobs', '12', 'news',
  '18', 'forums', '28', 'shop', '36', 'books', '39', 'short_vids', '49', 'img_feed',
  ...LENS_VIEWS.filter(v => v !== LENS_WITH_TEXT),
]);
const PLAIN_TBM = new Set(['isch', 'vid', 'shop', 'lcl', 'nws', 'bks', 'pts']);

const GOOGLE_HOST = '(www\\.)?google\\.([a-z]{2,3}|com?\\.[a-z]{2})';
const GOOGLE_HOST_RE = new RegExp(`^${GOOGLE_HOST}$`);
const BING_HOST_RE   = /^(.+\.)?bing\.com$/;
const BING_PATH      = '/(images/|videos/|news/|shop/)?(search|async)';
const BING_PATH_RE   = new RegExp(`^${BING_PATH}`);
const LENS_PATH      = '/searchbyimage';

const LENS_PAGE = '/blocked.html?reason=google-lens';

// ---------------------------------------------------------------------------
// declarativeNetRequest rules — ids 3001-3009
// ---------------------------------------------------------------------------

// Above every allow rule in rules.js, including override codes (20): allowing
// google.com, for a lesson or by override, must not switch SafeSearch off or
// AI back on. A rewrite can't open up a blocked site either: Chrome skips a
// redirect whose result is the same URL, so the rewritten request falls
// through to the normal block rules.
//
// A skipped redirect does hide other *regex* rules at its own priority or
// below, and the SafeSearch rule matches every search. So it has to stay the
// lowest of these, with the AI rewrites above it and the Lens block on top.
export const SEARCH_RULE_PRIORITY = 30;
const AI_PRIORITY   = SEARCH_RULE_PRIORITY + 1;
const LENS_PRIORITY = SEARCH_RULE_PRIORITY + 2;

const PAGE_FRAMES = ['main_frame', 'sub_frame'];

// A query string with no udm= or tbm= in it. RE2 has no lookahead, so "not this
// name" is spelled out letter by letter. Chrome rejects any regex over 2KB
// compiled, and one rejected rule fails the whole batch, so keep this small and
// try changes in a real browser: Node can't check that limit.
const NO_VIEW_PARAM =
  '&*(([^ut&]|u([^d&]|d([^m&]|m[^=&]))|t([^b&]|b([^m&]|m[^=&])))[^&]*(&+|$))*$';

function redirect(id, priority, regexFilter, target, resourceTypes = PAGE_FRAMES) {
  return {
    id,
    priority,
    action:    { type: 'redirect', redirect: target },
    condition: { regexFilter, isUrlFilterCaseSensitive: true, resourceTypes },
  };
}

const setParam = (key, value) => ({
  transform: { queryTransform: { addOrReplaceParams: [{ key, value }] } },
});

export function buildSearchRules(policy) {
  const rules  = [];
  const search = `^https?://${GOOGLE_HOST}/search\\?`;

  if (policy?.safe_search === true) {
    rules.push(redirect(3001, SEARCH_RULE_PRIORITY, search, setParam('safe', 'active')));
    // Bing loads further image/video results in the background, so those
    // requests need the parameter too.
    rules.push(redirect(3002, SEARCH_RULE_PRIORITY, `^https?://([a-z0-9-]+\\.)*bing\\.com${BING_PATH}`,
      setParam('adlt', 'strict'), [...PAGE_FRAMES, 'xmlhttprequest']));
  }

  if (policy?.block_ai_mode === true) {
    rules.push(redirect(3003, AI_PRIORITY, `${search}(.*&)?udm=(${AI_MODE_VIEWS.join('|')})(&|$)`,
      setParam('udm', WEB_VIEW)));
    rules.push(redirect(3004, AI_PRIORITY, `^https?://${GOOGLE_HOST}/ai/?(\\?|$)`,
      { url: 'https://www.google.com/' }));
  }

  if (policy?.block_ai_overviews === true) {
    rules.push(redirect(3005, AI_PRIORITY, `${search}${NO_VIEW_PARAM}`,
      setParam('udm', WEB_VIEW)));
    if (policy.block_google_lens !== true) {
      rules.push(redirect(3006, AI_PRIORITY, `${search}(.*&)?udm=${LENS_WITH_TEXT}(&|$)`,
        setParam('udm', LENS_IMAGE)));
    }
  }

  if (policy?.block_google_lens === true) {
    rules.push(redirect(3007, LENS_PRIORITY,
      `${search}(.*&)?(lns_mode=|vsrid=|udm=(${LENS_VIEWS.join('|')})(&|$))`,
      { extensionPath: LENS_PAGE }));
    rules.push(redirect(3008, LENS_PRIORITY,
      `^https?://(lens\\.google\\.com/|${GOOGLE_HOST}${LENS_PATH})`,
      { extensionPath: LENS_PAGE }));
    // The upload from the search box runs in the background of the Google page.
    rules.push({
      id:        3009,
      priority:  LENS_PRIORITY,
      action:    { type: 'block' },
      condition: {
        requestDomains: ['lens.google.com'],
        resourceTypes:  ['xmlhttprequest', 'script', 'image', 'other'],
      },
    });
  }

  return rules;
}

// ---------------------------------------------------------------------------
// Post-navigation check
// ---------------------------------------------------------------------------

/**
 * Returns the URL the tab should be on instead, or null if `url` is fine.
 * An extension page is returned as a bare "/blocked.html?..." path.
 * Always returns null for its own output, so it can't loop.
 */
export function fixSearchUrl(url, policy) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const q = u.searchParams;

  if (BING_HOST_RE.test(u.hostname)) {
    if (policy?.safe_search !== true || !BING_PATH_RE.test(u.pathname)) return null;
    return setOnly(u, { adlt: 'strict' });
  }

  if (u.hostname === 'lens.google.com') {
    return policy?.block_google_lens === true ? LENS_PAGE : null;
  }

  if (!GOOGLE_HOST_RE.test(u.hostname)) return null;

  if (policy?.block_google_lens === true && u.pathname.startsWith(LENS_PATH)) return LENS_PAGE;
  if (policy?.block_ai_mode === true && /^\/ai\/?$/.test(u.pathname)) return 'https://www.google.com/';
  if (u.pathname !== '/search') return null;

  // A repeated parameter is judged on every copy: which one Google honours
  // isn't documented.
  const views  = q.getAll('udm');
  const isLens = views.some(v => LENS_VIEWS.includes(v)) || q.has('lns_mode') || q.has('vsrid');
  if (policy?.block_google_lens === true && isLens) return LENS_PAGE;

  const want = {};
  if (policy?.safe_search === true) want.safe = 'active';

  if (policy?.block_ai_mode === true && views.some(v => AI_MODE_VIEWS.includes(v))) {
    want.udm = WEB_VIEW;
  } else if (policy?.block_ai_overviews === true) {
    const tbm   = q.getAll('tbm');
    const plain = views.length > 0
      ? views.every(v => PLAIN_VIEWS.has(v))
      : tbm.length > 0 && tbm.every(v => PLAIN_TBM.has(v));
    // AI Mode is its own switch, so leave it alone when only overviews are off.
    const isAiMode = views.length === 1 && AI_MODE_VIEWS.includes(views[0]);
    if (!plain && !isAiMode) {
      want.udm = views.length === 1 && views[0] === LENS_WITH_TEXT ? LENS_IMAGE : WEB_VIEW;
    }
  }

  return setOnly(u, want);
}

function setOnly(u, want) {
  const q = u.searchParams;
  const wrong = Object.entries(want).filter(([k, v]) => {
    const all = q.getAll(k);
    return all.length !== 1 || all[0] !== v;
  });
  if (wrong.length === 0) return null;
  for (const [k, v] of wrong) q.set(k, v); // set() also drops repeats
  return u.toString();
}
