// Which rule decides for a site, from a policy's lists of allowed and blocked
// sites. siteRules() in chrome-extension/src/lib/rules.js follows the same order.
//
// With policies that inherit by level (policy.closest) the most exact address
// wins: with google.com allowed and sites.google.com blocked, sites.google.com is
// blocked. Without it, an allowed address always wins.
const under = (host, list) => (list || []).some(d => host === d || host.endsWith(`.${d}`));

// The longest listed address that covers the host, or ''.
function closest(host, list) {
  let found = '';
  for (const d of list || []) if (d.length > found.length && (host === d || host.endsWith(`.${d}`))) found = d;
  return found;
}

// 'allow', 'deny' or null. Blocked wins when both lists have the same address.
function siteRule(host, { closest: byLevel, resolvedAllowDomains: allow, resolvedDenyDomains: deny }) {
  if (!byLevel) return under(host, allow) ? 'allow' : under(host, deny) ? 'deny' : null;
  const a = closest(host, allow), d = closest(host, deny);
  return !a && !d ? null : a.length > d.length ? 'allow' : 'deny';
}

// Why the District policy blocks a site, or null. Nothing a lower level allows
// opens it. lookup: { isBlocklisted(host, lists), category(host) }
async function districtBlock(host, { final }, lookup) {
  if (!final) return null;
  const rule = siteRule(host, { closest: true, resolvedAllowDomains: final.allow, resolvedDenyDomains: final.deny });
  if (rule) return rule === 'deny' ? 'deny_list' : null;
  if (final.blocklists.length && await lookup.isBlocklisted(host, final.blocklists)) return 'blocklist';
  const category = await lookup.category(host);
  return category && final.categories.includes(category) ? `category:${category}` : null;
}

module.exports = { siteRule, districtBlock, closest, under };
