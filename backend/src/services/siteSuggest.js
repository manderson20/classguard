// Works out what to do with each site in an imported list: is it a website at
// all, should it be left out because schools rely on it, and which category
// fits. Pure functions with no database or network access.
const net = require('net');
const { isValidDomain } = require('./goguardianImport');
const { classify } = require('./domainClassifier');
const { SCHOOL_SERVICES, SHARED_HOSTS, KNOWN, NAME_RULES, PAGE_TERMS } = require('../data/siteHints');

const under = (host, parent) => host === parent || host.endsWith(`.${parent}`);

// host and each parent, most specific first, down to two labels.
function withParents(host) {
  const parts = host.split('.');
  return parts.slice(0, -1).map((_, i) => parts.slice(i).join('.'));
}

// "https://www.Example.com/path" -> { host: 'example.com' }
// Anything that isn't a website name -> { reason }
function normalizeSite(raw) {
  let s = String(raw ?? '').trim().toLowerCase();
  if (!s) return { reason: 'Empty' };
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^\*\./, '');
  s = s.split(/[/?#]/)[0].split('@').pop().replace(/^\[|\]$/g, '');
  if (net.isIP(s) || net.isIP(s.replace(/:\d+$/, ''))) return { reason: 'IP address' };
  s = s.replace(/:\d+$/, '').replace(/\.$/, '');
  if (/[^\x00-\x7f]/.test(s)) {
    try { s = new URL(`http://${s}`).hostname; } catch { return { reason: 'Not a website address' }; }
  }
  if (s.startsWith('www.') && s.split('.').length > 2) s = s.slice(4);
  // Some games and mirrors use labels ending in a hyphen, which browsers accept.
  if (!isValidDomain(s.replace(/-+(?=\.)/g, ''))) return { reason: 'Not a website address' };
  if (/^(ac|co|com|edu|gov|net|org)\.[a-z]{2}$/.test(s)) return { reason: 'Covers a whole country’s sites' };
  return { host: s };
}

const KNOWN_BY_DOMAIN = new Map(Object.entries(KNOWN).flatMap(([slug, list]) => list.map(d => [d, slug])));

// The part of the address someone chose: no ending, and no shared host.
function ownName(host) {
  const shared = SHARED_HOSTS.filter(h => host.endsWith(`.${h}`)).sort((a, b) => b.length - a.length)[0];
  return shared ? host.slice(0, -shared.length - 1) : host.replace(/\.[a-z0-9-]+$/, '');
}

const isPublicBody = host => /\.(edu|gov|mil)$/.test(host) || /\.k12\.[a-z]{2}\.us$/.test(host);

// A category guess from the address alone, or null.
// sure: false means a person should check it.
function suggestFromName(host) {
  if (host.startsWith('games.') && host.split('.').length > 2) return { slug: 'gaming', why: 'Games section of a site', sure: true };
  for (const d of withParents(host)) {
    if (KNOWN_BY_DOMAIN.has(d)) return { slug: KNOWN_BY_DOMAIN.get(d), why: 'Well-known site', sure: true };
  }
  if (isPublicBody(host)) return null;
  const name = ownName(host);
  for (const rule of NAME_RULES) {
    const match = (rule.whole ? host : name).match(rule.re);
    if (match) return { slug: rule.slug, why: `Address contains “${match[0].replace(/^[.-]|[.-]$/g, '') || match[0]}”`, sure: rule.sure !== false };
  }
  const keyword = classify(name);
  return keyword ? { slug: keyword.slug, why: 'Wording in the address', sure: false } : null;
}

// Why this site should be left out unless a person decides otherwise, or null.
// allowed and own are domain lists from this server.
function leaveOutReason(host, { allowed = [], own = [] } = {}) {
  if (own.some(d => under(host, d))) return 'Your own domain';
  if (allowed.some(d => under(host, d))) return 'On an allow list in ClassGuard';
  if (allowed.some(d => under(d, host))) return 'Part of it is on an allow list in ClassGuard';
  if (SHARED_HOSTS.includes(host) || /^s3[.-][a-z0-9.-]*amazonaws\.com$/.test(host)) return 'Hosts many unrelated sites';
  if (isPublicBody(host)) return 'School or government site';
  // An address like gemini.google.com is a service of its own.
  if (KNOWN_BY_DOMAIN.get(host) === 'ai_tools') return null;
  if (SCHOOL_SERVICES.some(d => under(host, d))) return 'Schools often need it, so probably only part of it was blocked';
  return null;
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PAGE_RULES = Object.entries(PAGE_TERMS).map(([slug, terms]) => ({
  slug, terms: terms.map(t => ({ t, re: new RegExp(`(^|[^a-z0-9])${escapeRe(t)}([^a-z0-9]|$)`) })),
}));

// A category guess from a home page's title and description, or null.
function suggestFromPage({ title = '', description = '' }) {
  const head = title.toLowerCase(), rest = description.toLowerCase();
  const scored = PAGE_RULES.map(({ slug, terms }) => {
    let score = 0;
    const words = [];
    for (const { t, re } of terms) {
      const points = (re.test(head) ? 3 : 0) + (re.test(rest) ? 1 : 0);
      if (points) { score += points; words.push(t); }
    }
    return { slug, score, words };
  }).sort((a, b) => b.score - a.score);
  // A page of unblocked games also has every word an ordinary game site has.
  if (scored.some(s => s.slug === 'unblocked_games' && s.score)) scored.splice(scored.findIndex(s => s.slug === 'gaming'), 1);
  const [best, next] = scored;
  if (best.score < 2 || best.score === next.score) return null;
  return {
    slug: best.slug,
    why: `Home page mentions ${best.words.slice(0, 3).join(', ')}`,
    sure: best.score >= 4 && best.score >= next.score * 2,
    score: best.score,
  };
}

module.exports = { under, normalizeSite, withParents, suggestFromName, suggestFromPage, leaveOutReason };
