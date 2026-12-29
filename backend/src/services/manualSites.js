// Sites this school categorized by hand, for the block list each student's
// extension downloads. DNS blocks whole categories, but only on the school
// network and only by the network policy, so without this a student's own
// policy couldn't block a category, and nothing would block it at home.
const { query } = require('../db');
const redis = require('../redis');

// Every student's extension downloads the list each minute, so it is limited
// to the newest. On the school network DNS still blocks the rest.
const MAX_SITES = 3000;
const TTL = 30_000;
let memo = { at: 0, sites: [], allowed: new Set() };

const parents = host => host.split('.').slice(1).map((_, i, rest) => rest.slice(i).join('.'));

async function load() {
  if (Date.now() - memo.at < TTL) return memo;
  const [sites, allowed] = await Promise.all([
    query(`SELECT dc.domain, wc.slug FROM domain_categories dc
           JOIN website_categories wc ON wc.id = dc.category_id
           WHERE dc.is_override ORDER BY dc.created_at DESC NULLS LAST, dc.domain`),
    query('SELECT domain FROM allowlist_overrides'),
  ]);
  memo = { at: Date.now(), sites: sites.rows, allowed: new Set(allowed.rows.map(r => r.domain)) };
  return memo;
}

// categories: the slugs a policy blocks.
async function manualBlockedSites(categories) {
  if (!categories?.length || await redis.get('classguard:dry-run')) return [];
  const { sites, allowed } = await load();
  const blocked = new Set(categories);
  // A block covers subdomains. Where one of them was given a category that
  // isn't blocked, the extension can't tell them apart, so DNS decides.
  const mixed = new Set(sites.filter(s => !blocked.has(s.slug)).flatMap(s => parents(s.domain)));
  return sites
    .filter(s => blocked.has(s.slug) && !mixed.has(s.domain) && ![s.domain, ...parents(s.domain)].some(d => allowed.has(d)))
    .slice(0, MAX_SITES).map(s => s.domain);
}

const forgetManualSites = () => { memo.at = 0; };

module.exports = { manualBlockedSites, forgetManualSites };
