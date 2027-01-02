// What the "Choose what's blocked" step's choices lead to. Mirrors
// backend/src/services/siteListBlocking.js, which makes the actual changes.
export const EMPTY = { categories: {}, sites: {} };

// choices: { [policyId]: { categories: { slug: 'block'|'allow' }, sites: { host: ... } } }
export const categoryBlocked = (policy, slug, choices) =>
  policy.blocked.includes(slug) || choices[policy.id]?.categories[slug] === 'block';

const parents = host => host.split('.').slice(0, -1).map((_, i, all) => [...all.slice(i), host.split('.').at(-1)].join('.'));

// Whether a policy blocks a site after the import.
export function siteBlocked(policy, row, choices) {
  const own = choices[policy.id]?.sites[row.host];
  const forCategory = choices[policy.id]?.categories[row.slug];
  const rules = parents(row.host).map(d => policy.rules[d]);
  const [exact, ...above] = rules;
  if (above.includes('allow')) return false;
  if ((own || forCategory) === 'allow') return false;
  if (own === 'block') return true;
  if (exact === 'allow') return false;
  if (rules.includes('deny') || forCategory === 'block') return true;
  return categoryBlocked(policy, row.slug, choices);
}

// Only the choices that still apply: a site may have been skipped, or a policy
// unticked, since they were made.
export function toRequest(rows, choices, policyIds) {
  const hosts = new Set(rows.map(r => r.host)), slugs = new Set(rows.map(r => r.slug));
  const keep = (o, set) => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => v && set.has(k)));
  return policyIds
    .map(id => ({ policy_id: id, categories: keep(choices[id]?.categories, slugs), sites: keep(choices[id]?.sites, hosts) }))
    .filter(b => Object.keys(b.categories).length + Object.keys(b.sites).length > 0);
}

const PLACE = { on_campus: ' while at school', off_campus: ' while away from school' };
// Who a policy reaches, in words.
export function reach(p) {
  const out = [];
  if (p.network) out.push('Every device on the school network, staff included');
  const people = p.targets.filter(t => t.type !== 'subnet').map(t => `${t.name || 'someone removed'}${PLACE[t.location] || ''}`);
  if (people.length) {
    const names = `${people.slice(0, 4).join(', ')}${people.length > 4 ? ` and ${people.length - 4} more` : ''}`;
    out.push(p.for_staff ? `Staff in Chrome in ${names}` : p.has_students ? `Students’ Chrome in ${names}` : `${names}: no student accounts there, so it changes nothing in Chrome`);
  }
  if (p.is_default) out.push('Chrome for students without another policy');
  const nets = p.targets.filter(t => t.type === 'subnet').map(t => t.name);
  if (nets.length) out.push(`Devices without the extension on ${nets.join(', ')}`);
  return out.length ? out.join('. ') : 'Not assigned to anyone yet';
}
