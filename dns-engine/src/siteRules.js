// Which rule decides for a name when policies inherit by level. The same order as
// backend/src/services/siteRules.js: the most exact address wins, and blocked wins
// when both lists have the same one.
function closest(host, list) {
  let found = '';
  for (const d of list || []) if (d.length > found.length && (host === d || host.endsWith(`.${d}`))) found = d;
  return found;
}

// 'allow', 'deny' or null
function siteRule(host, allow, deny) {
  const a = closest(host, allow), d = closest(host, deny);
  return !a && !d ? null : a.length > d.length ? 'allow' : 'deny';
}

// What the District policy's own websites say: 'deny_list', null when it allows
// the site, or undefined when its blocklists and categories decide.
function districtRule(host, final) {
  const rule = siteRule(host, final?.allow, final?.deny);
  return rule === 'deny' ? 'deny_list' : rule === 'allow' ? null : undefined;
}

module.exports = { siteRule, districtRule };
