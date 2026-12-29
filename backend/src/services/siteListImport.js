// Website list import: analyze a list of sites, save the chosen categories as
// this server's own ("manual") ones, and undo a past import.
// A manual category wins over the downloaded lists. It never blocks anything
// by itself: each policy decides, and siteListBlocking.js changes those.
const { query, withTransaction } = require('../db');
const { effectiveCategories, refreshCachedDomains } = require('./categoryImport');
const { checkChoices, hasChoice, applyChoices, revertChoices, refreshPolicies } = require('./siteListBlocking');
const { normalizeSite, withParents, suggestFromName, leaveOutReason } = require('./siteSuggest');

const MAX_SITES = 20_000;

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

// Domains this server already allows, and the district's own domains.
async function serverDomains() {
  const [allowed, settings] = await Promise.all([
    query(`SELECT domain FROM allowlist_overrides
           UNION SELECT domain FROM policy_domain_rules WHERE rule_type = 'allow'`),
    query(`SELECT value FROM settings WHERE key IN ('google_workspace_domain', 'ldap_google_domain')`),
  ]);
  const hosts = list => [...new Set(list.map(v => normalizeSite(v).host).filter(Boolean))];
  return { allowed: hosts(allowed.rows.map(r => r.domain)), own: hosts(settings.rows.map(r => r.value)) };
}

// sites: [{ host, count, slug? }], slug when the file had a category column.
// Every row comes back in one of these groups:
//   manual   already categorized by hand on this server
//   listed   already categorized by a downloaded list
//   leave    probably shouldn't be categorized as a whole site (see reason)
//   suggest  a category was found
//   unknown  nothing found
async function analyze(sites) {
  if (!Array.isArray(sites) || !sites.length) throw badRequest('The list has no sites in it');
  if (sites.length > MAX_SITES) throw badRequest(`A list can have up to ${MAX_SITES.toLocaleString('en-US')} sites. Split the file and import it in parts.`);

  const merged = new Map();
  const invalid = new Map();
  for (const s of sites) {
    const { host, reason } = normalizeSite(s?.host);
    const count = Math.max(0, Math.trunc(Number(s?.count)) || 0);
    if (!host) { invalid.set(String(s?.host ?? '').slice(0, 100), reason); continue; }
    const row = merged.get(host) || { host, count: 0, slug: null };
    row.count += count;
    row.slug ||= typeof s.slug === 'string' ? s.slug : null;
    merged.set(host, row);
  }

  const { rows: cats } = await query('SELECT slug FROM website_categories');
  const slugs = new Set(cats.map(c => c.slug));
  const current = await effectiveCategories([...new Set([...merged.keys()].flatMap(withParents))]);
  const domains = await serverDomains();

  const rows = [...merged.values()].map(({ host, count, slug }) => {
    const exact  = current.get(host);
    const via    = withParents(host).find(d => current.has(d));
    const now    = via ? { slug: current.get(via).slug, via, source: current.get(via).source } : null;
    const guess  = slugs.has(slug) ? { slug, why: 'Category in your file', sure: true } : suggestFromName(host);
    const suggestion = guess && slugs.has(guess.slug) ? guess : null;
    const base   = { host, count, current: now, suggestion };
    if (exact?.is_override) return { ...base, group: 'manual' };
    // The file's own category is a decision to apply, so it isn't held back
    // just because a downloaded list disagrees.
    const fromFile = slugs.has(slug) && slug !== now?.slug;
    if (exact && !fromFile) return { ...base, group: 'listed' };
    const reason = leaveOutReason(host, domains);
    if (reason) return { ...base, group: 'leave', reason };
    if (now && !fromFile) return { ...base, group: 'listed' };
    return { ...base, group: suggestion ? 'suggest' : 'unknown' };
  }).sort((a, b) => b.count - a.count || a.host.localeCompare(b.host));

  return { rows, invalid: [...invalid].map(([value, reason]) => ({ value, reason })) };
}

// Categories, and which policies block each, so the last step can say what an
// import will actually do.
async function categoryOptions() {
  const { rows } = await query(`
    SELECT wc.slug, wc.name, wc.risk_level, COALESCE(wc.is_blocked_default, false) AS blocked_default,
           COALESCE(array_agg(p.name ORDER BY p.name) FILTER (WHERE pcr.action = 'block'), '{}') AS blocked_by,
           COALESCE(array_agg(p.name ORDER BY p.name) FILTER (WHERE pcr.action = 'allow'), '{}') AS allowed_by
    FROM website_categories wc
    LEFT JOIN policy_category_rules pcr ON pcr.category_id = wc.id
    LEFT JOIN policies p ON p.id = pcr.policy_id
    GROUP BY wc.id ORDER BY wc.name`);
  return rows;
}

// sites: [{ host, slug, keep? }]. keep: the site already has this category, so
// it's saved as this server's own only if a blocking choice covers it (see
// siteListBlocking.js). blocking: the choices, per policy.
// Returns { id, saved, unchanged, rules, still_open }.
async function save({ name, sites, blocking, userId }) {
  if (!Array.isArray(sites) || !sites.length) throw badRequest('Choose at least one site to import');
  if (sites.length > MAX_SITES) throw badRequest(`Import up to ${MAX_SITES.toLocaleString('en-US')} sites at a time`);
  const { rows: cats } = await query('SELECT id, slug FROM website_categories');
  const idOf = new Map(cats.map(c => [c.slug, c.id]));
  const wanted = new Map();
  const listed = new Map();
  for (const s of sites) {
    const { host, reason } = normalizeSite(s?.host);
    if (!host) throw badRequest(`“${String(s?.host).slice(0, 100)}” can’t be imported: ${reason}`);
    if (!idOf.has(s.slug)) throw badRequest(`Choose a category for ${host}`);
    listed.set(host, s.slug);
    if (!s.keep) wanted.set(host, idOf.get(s.slug));
  }
  const choices = checkChoices(blocking, listed, idOf);
  for (const [host, slug] of listed) if (hasChoice(choices, host, slug)) wanted.set(host, idOf.get(slug));

  const result = await withTransaction(async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('category_imports'))`);
    const { rows: existing } = await client.query(
      `SELECT domain, category_id, source, confidence, COALESCE(is_override, false) AS is_override, created_at
       FROM domain_categories WHERE domain = ANY($1)`, [[...wanted.keys()]]);
    const rowsOf = new Map();
    for (const r of existing) rowsOf.set(r.domain, [...(rowsOf.get(r.domain) || []), r]);

    const items = [];
    for (const [domain, category_id] of wanted) {
      const rows = rowsOf.get(domain) || [];
      const overrides = rows.filter(r => r.is_override);
      if (overrides.length === 1 && overrides[0].category_id === category_id) continue;
      items.push({ domain, category_id, previous: rows.filter(r => r.is_override || r.category_id === category_id) });
    }
    const { changes, stillOpen } = await applyChoices(client, { blocking: choices, sites: listed, idOf, userId });
    if (!items.length && !changes.length) return { id: null, domains: [], changes, stillOpen };

    const { rows: [record] } = await client.query(
      'INSERT INTO category_imports (name, site_count, created_by, policy_changes) VALUES ($1, $2, $3, $4) RETURNING id',
      [String(name || '').trim().slice(0, 200) || 'Website list', items.length, userId, JSON.stringify(changes)]);
    const payload = JSON.stringify(items);
    const FROM_ITEMS = 'FROM jsonb_to_recordset($1::jsonb) AS i(domain text, category_id uuid, previous jsonb)';
    await client.query(
      `INSERT INTO category_import_items (import_id, domain, category_id, previous)
       SELECT $2, i.domain, i.category_id, i.previous ${FROM_ITEMS}`, [payload, record.id]);
    await client.query(
      `DELETE FROM domain_categories WHERE is_override AND domain = ANY($1)`, [items.map(i => i.domain)]);
    await client.query(
      `INSERT INTO domain_categories (domain, category_id, source, confidence, is_override)
       SELECT i.domain, i.category_id, 'manual', 100, true ${FROM_ITEMS}
       ON CONFLICT (domain, category_id) DO UPDATE SET source = 'manual', confidence = 100, is_override = true`, [payload]);
    return { id: record.id, domains: items.map(i => i.domain), changes, stillOpen };
  });

  await refreshCachedDomains(result.domains);
  await refreshPolicies();
  return {
    id: result.id, saved: result.domains.length, unchanged: wanted.size - result.domains.length,
    rules: result.changes.length, still_open: result.stillOpen,
  };
}

async function history() {
  const { rows } = await query(`
    SELECT ci.id, ci.name, ci.site_count, ci.created_at,
           jsonb_array_length(ci.policy_changes) AS rule_count, u.full_name AS created_by_name
    FROM category_imports ci LEFT JOIN users u ON u.id = ci.created_by
    ORDER BY ci.created_at DESC LIMIT 50`);
  return rows;
}

// Puts back what each site had before the import. A site that someone has
// changed again since then is left as it is now, and so is a policy rule.
async function undo(id, { canEditPolicies = false } = {}) {
  const result = await withTransaction(async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('category_imports'))`);
    const { rows: [record] } = await client.query('SELECT policy_changes FROM category_imports WHERE id = $1', [id]);
    if (!record) return null;
    if (record.policy_changes.length && !canEditPolicies) {
      throw Object.assign(new Error('This import also changed policies. Ask someone who can edit policies to undo it.'), { status: 403 });
    }
    const rules = await revertChoices(client, id, record.policy_changes);
    const { rows: items } = await client.query(
      `SELECT i.domain, i.category_id, i.previous,
              EXISTS (SELECT 1 FROM domain_categories dc
                      WHERE dc.domain = i.domain AND dc.category_id = i.category_id AND dc.is_override) AS unchanged
       FROM category_import_items i WHERE i.import_id = $1`, [id]);
    // If a later import replaced this one's category, undoing that one must not
    // bring back what is being undone now.
    await client.query(
      `UPDATE category_import_items later SET previous = mine.previous
       FROM category_import_items mine
       WHERE mine.import_id = $1 AND later.import_id <> $1 AND later.domain = mine.domain
         AND later.previous @> jsonb_build_array(jsonb_build_object('category_id', mine.category_id, 'is_override', true))`, [id]);
    await client.query('DELETE FROM category_imports WHERE id = $1', [id]);
    const revert = items.filter(i => i.unchanged);
    const domains = revert.map(i => i.domain);
    await client.query('DELETE FROM domain_categories WHERE is_override AND domain = ANY($1)', [domains]);
    await client.query(
      `INSERT INTO domain_categories (domain, category_id, source, confidence, is_override, created_at)
       SELECT p.domain, p.category_id, p.source, p.confidence, p.is_override, p.created_at
       FROM jsonb_to_recordset($1::jsonb)
         AS p(domain text, category_id uuid, source text, confidence smallint, is_override boolean, created_at timestamptz)
       WHERE EXISTS (SELECT 1 FROM website_categories wc WHERE wc.id = p.category_id)
       ON CONFLICT (domain, category_id) DO NOTHING`, [JSON.stringify(revert.flatMap(i => i.previous))]);
    return { domains, kept: items.length - revert.length, rules };
  });
  if (!result) return null;
  await refreshCachedDomains(result.domains);
  await refreshPolicies();
  return { undone: result.domains.length, kept: result.kept, rules_undone: result.rules.undone, rules_kept: result.rules.kept };
}

module.exports = { serverDomains, analyze, categoryOptions, save, history, undo };
