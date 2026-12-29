// Decides whether a website nobody has categorized should be blocked, shown to
// a person, or left alone. Pure functions with no database or network access.
//
// Evidence comes from four places:
//   address   words in the site's name, or a well-known site
//   home      the site's own home page, read by this server
//   page      the page the student opened, checked on their device
//   links     how many known bad sites that page links to
// Points add up per category, and only categories the student's own policy
// blocks are considered.
//
// "page" and "links" are reported by a student's device, so they can be faked,
// and the page may just show what that student typed. They can send a site to a
// person, but never block it for everyone without the address or home page
// agreeing. The one exception is a site that labels itself as adult.
const { PAGE_TERMS, PART_OF } = require('../data/siteHints');
const { SERIOUS, REVIEW_ONLY, BODY_TERMS, CAUTION, CAUTION_HOST, LEARNING, ADULT_RATING, COPIED_SIGN_INS } = require('../data/siteSignals');

// Points needed to block, and to ask a person.
const LEVELS = {
  careful:  { block: 100, review: 60 },
  balanced: { block: 80,  review: 40 },
  strict:   { block: 60,  review: 30 },
};

// The category to count evidence under: see PART_OF.
const under = (slug, categories) => (!categories.includes(slug) && categories.includes(PART_OF[slug]) ? PART_OF[slug] : slug);

// Phrases for the device to look for: [{ term, slug }].
function termsFor(categories, keywords = []) {
  const terms = new Map();
  const add = (term, slug) => { if (!terms.has(term)) terms.set(term, slug); };
  for (const slug of categories) {
    // The school's own flagged words come first, then the built-in ones.
    for (const k of keywords) if (k.category === slug) add(k.keyword.toLowerCase(), slug);
    for (const t of [...(BODY_TERMS[slug] || []), ...(PAGE_TERMS[slug] || [])]) add(t, slug);
  }
  for (const slug of Object.keys(PART_OF)) {
    const as = under(slug, categories);
    if (as !== slug) for (const t of PAGE_TERMS[slug] || []) add(t, as);
  }
  return [...terms].map(([term, slug]) => ({ term, slug }));
}

const list = words => words.slice(0, 4).map(w => `“${w}”`).join(', ');

// address:  suggestFromName() result or null
// home:     lookupSite() result, or null if it wasn't read
// page:     { title, head: [term], body: [term], rating, password } from the device
// links:    { slug: count } of known sites the page links to
// Returns { status: 'blocked' | 'review' | 'clear', slug, score, reasons: [text] }
function decide({ host, address = null, home = null, page = {}, links = {}, terms = [], categories = [], level = 'balanced', reviewOnly = false }) {
  if (address) address = { ...address, slug: under(address.slug, categories) };
  if (home?.slug) home = { ...home, slug: under(home.slug, categories) };
  const limits = LEVELS[level] || LEVELS.balanced;
  const found = new Map(categories.map(slug => [slug, { score: 0, reasons: [], sources: new Set(), labelled: false }]));
  const add = (slug, source, points, reason) => {
    const f = found.get(slug);
    if (!f || !points) return;
    f.score = Math.min(100, f.score + points);
    f.reasons.push(reason);
    f.sources.add(source);
  };

  if (address) {
    const wellKnown = address.why === 'Well-known site';
    const points = wellKnown ? 100 : !address.sure ? 35 : ['adult', 'violence'].includes(address.slug) ? 80 : 60;
    add(address.slug, address.sure ? 'address' : 'address-guess', points, address.why);
  }
  if (home?.slug) add(home.slug, 'home', home.labelled ? 100 : home.score >= 6 ? 80 : home.sure ? 60 : 30, home.why);

  const slugOf = new Map(terms.map(t => [t.term, t.slug]));
  const count = words => {
    const bySlug = {};
    for (const w of new Set(words || [])) if (slugOf.has(w)) (bySlug[slugOf.get(w)] ||= []).push(w);
    return bySlug;
  };
  const head = count(page.head), body = count(page.body);
  for (const slug of new Set([...Object.keys(head), ...Object.keys(body)])) {
    const h = head[slug]?.length || 0, b = body[slug]?.length || 0;
    const points = (h >= 1 && b >= 3) || (h >= 2 && b >= 2) ? 50 : (h >= 1 && b >= 1) || b >= 4 ? 35 : h >= 1 || b >= 2 ? 20 : 0;
    add(slug, 'page', points, `The page the student opened mentions ${list([...new Set([...(head[slug] || []), ...(body[slug] || [])])])}`);
  }
  for (const [slug, n] of Object.entries(links)) {
    if (!SERIOUS.includes(slug)) continue;
    add(slug, 'links', n >= 5 ? 30 : n >= 2 ? 15 : 0, `The page links to ${n} known sites in this category`);
  }
  if (ADULT_RATING.test(page.rating || '') && found.has('adult')) {
    add('adult', 'page', 85, 'The page labels itself as adult');
    found.get('adult').labelled = true;
  }
  const title = String(page.title || '');
  const copied = page.password && COPIED_SIGN_INS.find(b => title.toLowerCase().includes(b) && !host.includes(b.split(' ')[0]));
  if (copied) add('phishing', 'page', 45, `Asks for a password and names ${copied}, but the address isn’t theirs`);

  const [slug, best] = [...found].sort((a, b) => b[1].score - a[1].score)[0] || [];
  if (!best?.score) return { status: 'clear', slug: null, score: 0, reasons: [] };

  const labelled = best.labelled || home?.labelled;
  const serious  = SERIOUS.includes(slug);
  const reasons  = [...best.reasons];
  let mayBlock   = !reviewOnly && !REVIEW_ONLY.includes(slug);
  if (mayBlock && !labelled) {
    // Well-known sites aren't in doubt, so nothing else can hold them back.
    const known = address?.slug === slug && address.why === 'Well-known site';
    const aboutIt = CAUTION_HOST.test(host) || CAUTION.test(title) || home?.caution
      || (!serious && (LEARNING.test(host) || LEARNING.test(title) || home?.learning))
      || (home?.slug && home.sure && !found.has(home.slug));
    if (aboutIt && !known) {
      mayBlock = false;
      reasons.push('May be a news, help or learning site, so it wasn’t blocked automatically');
    }
    if (!best.sources.has('address') && !best.sources.has('home')) mayBlock = false;
    if (!serious && !known && !(best.sources.has('address') && best.sources.has('home'))) mayBlock = false;
  }

  const status = mayBlock && best.score >= limits.block ? 'blocked' : best.score >= limits.review ? 'review' : 'clear';
  return { status, slug: status === 'clear' ? null : slug, score: best.score, reasons: status === 'clear' ? [] : reasons };
}

module.exports = { decide, termsFor, LEVELS };
