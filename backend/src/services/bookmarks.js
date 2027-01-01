// The bookmarks Google Admin gives to students, as a source of allowed websites
// in a policy ("Google Managed Bookmarks"). Google is only asked by the sync. The
// last copy stays when it fails. policyLevels.js applies them.
const { query, withTransaction } = require('../db');
const { findManagedBookmarks } = require('./managedBookmarks');
const { recordOutcome } = require('./rosterSync');

const MAX_PATTERN = 1000;

// What a bookmark opens: a home page its whole website, any other address only
// that page and what is under it. → { site } or { page }, or null.
function opens(address) {
  let url;
  try { url = new URL(address); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  const rest = url.pathname.replace(/\/+$/, '') + url.search;
  if (!rest) return { site: host };
  // These mean something in a page address rule (Chrome's urlFilter), so the
  // address ends before them.
  const page = `||${host}${url.port ? `:${url.port}` : ''}${rest}`.slice(0, MAX_PATTERN).replace(/[*^].*$|(?<=^\|\|.+)\|.*$/, '');
  return page.includes('/') ? { page } : null;
}

// Every organizational unit's bookmarks: Map of OU -> { sites, pages }
async function opened(db = { query }) {
  const { rows } = await db.query('SELECT ou, sites FROM managed_bookmarks');
  return new Map(rows.map(({ ou, sites }) => {
    const all = sites.flatMap(s => s.urls).map(opens).filter(Boolean);
    return [ou, { sites: [...new Set(all.map(o => o.site).filter(Boolean))], pages: [...new Set(all.map(o => o.page).filter(Boolean))] }];
  }));
}

async function sync(actorId = null) {
  const error = await recordOutcome('bookmarks', async () => {
    const found = await findManagedBookmarks();
    await withTransaction(async (client) => {
      await client.query('DELETE FROM managed_bookmarks');
      for (const { ou, sites } of found) await client.query('INSERT INTO managed_bookmarks (ou, sites) VALUES ($1, $2)', [ou, JSON.stringify(sites)]);
      await client.query(`INSERT INTO settings (key, value) VALUES ('last_bookmarks_sync', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [new Date().toISOString()]);
      if (actorId) await client.query(`INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, 'bookmarks_synced', 'policy', $2)`, [actorId, JSON.stringify({ units: found.length })]);
    });
    await require('./policyResolver').invalidateAllPolicies();
  });
  return { ...await status(), setup: error?.setup || null };
}

// With every Google sync, by hand or at night, once a policy uses them.
async function syncIfUsed() {
  const { rows } = await query('SELECT 1 FROM policies WHERE allow_bookmarks LIMIT 1');
  if (rows[0]) await sync();
}

// For the policy editor: how the last sync went, and the units with their websites.
async function status() {
  const [{ rows: settings }, { rows: units }] = await Promise.all([
    query(`SELECT key, value FROM settings WHERE key IN ('last_bookmarks_sync', 'last_bookmarks_error')`),
    query('SELECT ou, sites FROM managed_bookmarks ORDER BY ou')]);
  const value = Object.fromEntries(settings.map(s => [s.key, s.value]));
  return { synced_at: value.last_bookmarks_sync || null, error: value.last_bookmarks_error || null, units };
}

module.exports = { opens, opened, sync, syncIfUsed, status };
