// Sites blocked by the automatic site check or on the Site Review page, for
// the block list each student's extension downloads. Its own file because
// policyResolver.js needs it and siteReview.js needs policyResolver.js.
const { query } = require('../db');
const redis = require('../redis');

// Every student's extension downloads this list each minute, so it is limited
// to the sites seen most recently. DNS and onVisit() still block the rest.
const MAX_SITES = 1000;

// categories: the slugs a policy blocks. host: check only this site.
// Follows the site's category as it is now, so changing it on the Categories
// page or allow-listing the site also unblocks it here.
async function blockedSites(categories, host = null) {
  if (!categories?.length || await redis.get('classguard:dry-run')) return [];
  const { rows } = await query(
    `SELECT sr.host FROM site_reviews sr
     JOIN LATERAL (
       SELECT wc.slug FROM domain_categories dc JOIN website_categories wc ON wc.id = dc.category_id
       WHERE dc.domain = sr.host
       ORDER BY dc.confidence DESC, COALESCE(dc.is_override, false) DESC, dc.created_at DESC NULLS LAST, wc.slug LIMIT 1
     ) now ON now.slug = ANY($1)
     WHERE sr.status = 'blocked' AND ($2::text IS NULL OR sr.host = $2)
       AND NOT EXISTS (SELECT 1 FROM allowlist_overrides a WHERE sr.host = a.domain OR sr.host LIKE '%.' || a.domain)
     ORDER BY sr.last_seen_at DESC LIMIT ${MAX_SITES}`, [categories, host]);
  return rows.map(r => r.host);
}

module.exports = { blockedSites };
