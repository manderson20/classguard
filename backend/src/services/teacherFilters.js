// The filters on My Filters: what teachers set for a class, kept for using again
// and sharing. Stored in teacher_scenes, their older name. One with no teacher
// is a school filter, which everyone can use and copy.
//
// A class copies the filter it starts with (see lessonFields), so changing a
// filter doesn't change a class that is going on.
const { query, withTransaction } = require('../db');
const { normalizeSite, under } = require('./siteSuggest');
const { canBlock, clean } = require('./macControl');
const { mainId } = require('./appFamilies');
const { blockedBySchool, resolveNetworkPolicy } = require('./policyResolver');

const MAX = { filters: 100, sites: 200, categories: 50, pages: 10, tabs: 50, apps: 30, shares: 100 };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });
// The last handler of each router that uses this file.
const answerError = (err, req, res, next) => (err.expose ? res.status(err.status).json({ error: err.message }) : next(err));

const list = (value, what, max) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw fail(400, `${what} must be a list`);
  if (value.length > max) throw fail(400, `${what}: at most ${max}`);
  return value;
};

function sites(value, what) {
  const hosts = list(value, what, MAX.sites).filter(v => typeof v !== 'string' || v.trim()).map((entry) => {
    const { host } = typeof entry === 'string' ? normalizeSite(entry) : {};
    if (!host) throw fail(400, `"${String(entry).slice(0, 100)}" isn't a website address`);
    return host;
  });
  return [...new Set(hosts)];
}

function pages(value) {
  const urls = list(value, 'Websites to open', MAX.pages).filter(v => typeof v !== 'string' || v.trim()).map((entry) => {
    const text = String(entry).trim();
    let url;
    try { url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`); } catch { /* below */ }
    if (!url || !/^https?:$/.test(url.protocol) || !normalizeSite(url.hostname).host || url.href.length > 2000) {
      throw fail(400, `"${text.slice(0, 100)}" isn't a website address`);
    }
    return url.href;
  });
  return [...new Set(urls)];
}

// Everything a filter does, checked and tidied. `loose` is for a class started
// without a saved filter, which may have an empty list.
async function settings(body, { loose = false } = {}) {
  const kind = body.kind ?? 'allow';
  if (!['allow', 'block'].includes(kind)) throw fail(400, "kind must be 'allow' or 'block'");
  const openUrls = pages(body.open_urls);
  let maxTabs = body.max_tabs ?? null;
  if (maxTabs === '') maxTabs = null;
  if (maxTabs !== null && !(Number.isInteger(maxTabs) && maxTabs >= 1 && maxTabs <= MAX.tabs)) {
    throw fail(400, `The tab limit must be 1 to ${MAX.tabs}`);
  }
  const apps = new Map(list(body.mac_apps, 'Apps', MAX.apps).map((a) => {
    const id = clean(a?.id, 200);
    const name = clean(a?.name, 100) || id;
    if (!id) throw fail(400, 'Choose apps from the list');
    if (!canBlock(id)) throw fail(400, `${name} can't be blocked, because the computer needs it`);
    return [id.toLowerCase(), { id, name }];
  }));

  const result = {
    kind, allowed_domains: [], blocked_domains: [], blocked_categories: [],
    open_urls: openUrls, max_tabs: maxTabs, mac_apps: [...apps.values()],
  };
  if (kind === 'allow') {
    // A website that opens when class starts has to be allowed too.
    const hosts = openUrls.map(u => normalizeSite(new URL(u).hostname).host);
    result.allowed_domains = sites(body.allowed_domains, 'Websites');
    for (const host of hosts) if (!result.allowed_domains.some(d => under(host, d))) result.allowed_domains.push(host);
    if (!loose && !result.allowed_domains.length) throw fail(400, 'Add at least one website');
    return result;
  }
  result.blocked_domains = sites(body.blocked_domains, 'Websites');
  const wanted = [...new Set(list(body.blocked_categories, 'Categories', MAX.categories).map(String))];
  const { rows } = await query('SELECT slug FROM website_categories WHERE slug = ANY($1) ORDER BY slug', [wanted]);
  result.blocked_categories = rows.map(r => r.slug);
  const shut = openUrls.find(u => result.blocked_domains.some(d => under(new URL(u).hostname, d)));
  if (shut) throw fail(400, `${new URL(shut).hostname} is on the blocked list, so it can't open when class starts`);
  if (!loose && ![result.blocked_domains, result.blocked_categories, openUrls, result.mac_apps].some(l => l.length) && !maxTabs) {
    throw fail(400, 'Add something for this filter to do');
  }
  return result;
}

const FIELDS = ['kind', 'allowed_domains', 'blocked_domains', 'blocked_categories', 'open_urls', 'max_tabs', 'mac_apps'];
const asValue = (field, value) => (['kind', 'max_tabs'].includes(field) ? value : JSON.stringify(value));

function nameOf(body) {
  const name = clean(body.name, 120);
  if (!name) throw fail(400, 'Give the filter a name');
  return { name, description: clean(body.description, 500) || null };
}

// --- Reading -----------------------------------------------------------------
// $1 is the person. Shared with them directly or through a group they're in.
const VISIBLE = `
  SELECT s.id, s.name, s.description, ${FIELDS.map(f => `s.${f}`).join(', ')}, s.suggested, s.created_at, s.updated_at, s.teacher_id,
         CASE WHEN s.teacher_id = $1 THEN 'mine' WHEN s.teacher_id IS NULL THEN 'school' ELSE 'shared' END AS scope,
         u.full_name AS owner_name,
         COALESCE(s.teacher_id = $1, false) OR COALESCE(sh.can_edit, false) AS can_edit,
         CASE WHEN s.teacher_id = $1 THEN ARRAY(
           SELECT COALESCE(g.name, p.full_name) FROM teacher_scene_shares x LEFT JOIN groups g ON g.id = x.group_id LEFT JOIN users p ON p.id = x.user_id
           WHERE x.scene_id = s.id ORDER BY g.name IS NULL, LOWER(COALESCE(g.name, p.full_name))) ELSE '{}' END AS shared_with
  FROM teacher_scenes s
  LEFT JOIN users u ON u.id = s.teacher_id
  LEFT JOIN LATERAL (
    SELECT bool_or(h.can_edit) AS can_edit, COUNT(*) AS n FROM teacher_scene_shares h
    WHERE h.scene_id = s.id AND (h.user_id = $1 OR h.group_id IN (SELECT group_id FROM group_members WHERE user_id = $1))
  ) sh ON true
  WHERE (s.teacher_id = $1 OR s.teacher_id IS NULL OR sh.n > 0)`;

const withoutTeacher = ({ teacher_id, ...rest }) => rest;
const visibleTo = async userId => (await query(`${VISIBLE} ORDER BY LOWER(s.name), s.id`, [userId])).rows.map(withoutTeacher);

async function oneFor(userId, id, { edit = false, own = false } = {}) {
  const { rows: [found] } = UUID.test(id) ? await query(`${VISIBLE} AND s.id = $2`, [userId, id]) : { rows: [] };
  if (!found) throw fail(404, 'Filter not found');
  if (own && found.scope !== 'mine') throw fail(403, 'Only the person who made this filter can do that');
  if (edit && !found.can_edit) throw fail(403, 'You can use and copy this filter, but not change it');
  return withoutTeacher(found);
}

// --- Writing. teacherId null: a school filter ----------------------------------
const taken = (err, teacherId) => {
  if (err.code !== '23505') throw err;
  throw fail(409, teacherId ? 'You already have a filter with that name' : 'There is already a school filter with that name');
};

async function insert(client, teacherId, { name, description }, values) {
  const { rows: [row] } = await client.query(
    `INSERT INTO teacher_scenes (teacher_id, name, description, ${FIELDS.join(', ')})
     VALUES ($1, $2, $3, ${FIELDS.map((_, i) => `$${i + 4}`).join(', ')}) RETURNING id`,
    [teacherId, name, description, ...FIELDS.map(f => asValue(f, values[f]))]);
  return row.id;
}

async function room(client, teacherId, wanted = 1) {
  const { rows: [{ n }] } = await client.query(
    'SELECT COUNT(*)::int AS n FROM teacher_scenes WHERE teacher_id IS NOT DISTINCT FROM $1', [teacherId]);
  if (n + wanted > MAX.filters) throw fail(400, `There is room for ${MAX.filters} filters, and ${n} are in use`);
}

async function create(teacherId, body) {
  const values = await settings(body);
  const names = nameOf(body);
  await room({ query }, teacherId);
  return insert({ query }, teacherId, names, values).catch(err => taken(err, teacherId));
}

async function update(id, body, teacherId) {
  const values = await settings(body);
  const { name, description } = nameOf(body);
  await query(
    `UPDATE teacher_scenes SET name = $2, description = $3, updated_at = NOW(), ${FIELDS.map((f, i) => `${f} = $${i + 4}`).join(', ')}
     WHERE id = $1`, [id, name, description, ...FIELDS.map(f => asValue(f, values[f]))]).catch(err => taken(err, teacherId));
}

// Adds filters under a free name: "Research", then "Research (2)". All or none.
async function addAll(teacherId, entries) {
  return withTransaction(async (client) => {
    await room(client, teacherId, entries.length);
    const { rows } = await client.query('SELECT name FROM teacher_scenes WHERE teacher_id IS NOT DISTINCT FROM $1', [teacherId]);
    const used = new Set(rows.map(r => r.name));
    const added = [];
    for (const { names, values } of entries) {
      let { name } = names;
      for (let n = 2; used.has(name); n += 1) name = `${names.name} (${n})`;
      used.add(name);
      added.push({ id: await insert(client, teacherId, { ...names, name }, values), name });
    }
    return added;
  });
}

const copy = (teacherId, filter) => addAll(teacherId, [{ names: { name: filter.name, description: filter.description }, values: filter }]);

// Filters from an exported file. One that can't be read is left out and named.
async function importAll(teacherId, filters) {
  if (!Array.isArray(filters) || !filters.length) throw fail(400, 'No filters found in that file');
  if (filters.length > MAX.filters) throw fail(400, `A file can hold at most ${MAX.filters} filters`);
  const ready = [];
  const skipped = [];
  for (const [i, entry] of filters.entries()) {
    try {
      ready.push({ names: nameOf(entry || {}), values: await settings(entry || {}) });
    } catch (err) {
      if (!err.status) throw err;
      skipped.push({ name: clean(entry?.name, 120) || `Filter ${i + 1}`, reason: err.message });
    }
  }
  return { added: ready.length ? await addAll(teacherId, ready) : [], skipped };
}

// --- Sharing -------------------------------------------------------------------
async function sharesOf(id) {
  const { rows } = await query(
    `SELECT h.user_id, h.group_id, h.can_edit, COALESCE(u.full_name, g.name) AS name, u.email
     FROM teacher_scene_shares h LEFT JOIN users u ON u.id = h.user_id LEFT JOIN groups g ON g.id = h.group_id
     WHERE h.scene_id = $1 ORDER BY LOWER(COALESCE(u.full_name, g.name))`, [id]);
  return rows;
}

// Staff, and groups with staff in them. Never students.
async function shareWith(userId, search) {
  const like = `%${String(search || '').trim().replace(/[\\%_]/g, '\\$&')}%`;
  const [{ rows: people }, { rows: groups }] = await Promise.all([
    query(
      `SELECT id AS user_id, full_name AS name, email FROM users
       WHERE role <> 'student' AND is_active AND id <> $1 AND (full_name ILIKE $2 OR email ILIKE $2)
       ORDER BY LOWER(full_name) LIMIT 20`, [userId, like]),
    query(
      `SELECT g.id AS group_id, g.name, COUNT(*)::int AS staff FROM groups g
       JOIN group_members m ON m.group_id = g.id JOIN users u ON u.id = m.user_id AND u.role <> 'student' AND u.is_active
       WHERE g.name ILIKE $1 GROUP BY g.id ORDER BY LOWER(g.name) LIMIT 20`, [like]),
  ]);
  return { groups, people };
}

async function setShares(id, value) {
  const shares = list(value, 'Shares', MAX.shares).map((s) => {
    const [userId, groupId] = [s?.user_id || null, s?.group_id || null];
    if (!!userId === !!groupId || !UUID.test(userId || groupId)) throw fail(400, 'Choose a person or a group');
    return { userId, groupId, canEdit: s.can_edit === true };
  });
  await withTransaction(async (client) => {
    await client.query('DELETE FROM teacher_scene_shares WHERE scene_id = $1', [id]);
    // Students are left out even if their id is sent.
    await client.query(
      `INSERT INTO teacher_scene_shares (scene_id, user_id, group_id, can_edit)
       SELECT $1, s.user_id, s.group_id, s.can_edit FROM unnest($2::uuid[], $3::uuid[], $4::boolean[]) AS s(user_id, group_id, can_edit)
       WHERE EXISTS (SELECT 1 FROM users u WHERE u.id = s.user_id AND u.role <> 'student') OR EXISTS (SELECT 1 FROM groups g WHERE g.id = s.group_id)
       ON CONFLICT DO NOTHING`,
      [id, shares.map(s => s.userId), shares.map(s => s.groupId), shares.map(s => s.canEdit)]);
  });
  return sharesOf(id);
}

// --- School filters ----------------------------------------------------------------
async function suggestions() {
  const { rows } = await query(
    `SELECT s.id, s.name, s.description, ${FIELDS.map(f => `s.${f}`).join(', ')}, u.full_name AS owner_name
     FROM teacher_scenes s JOIN users u ON u.id = s.teacher_id WHERE s.suggested = 'waiting' ORDER BY LOWER(s.name), s.id`);
  return rows;
}

// Accepting makes a copy for the school, so the teacher's own stays theirs.
async function answerSuggestion(id, accept) {
  const { rows: [filter] } = UUID.test(id)
    ? await query(`SELECT name, description, ${FIELDS.join(', ')} FROM teacher_scenes WHERE id = $1 AND suggested = 'waiting'`, [id]) : { rows: [] };
  if (!filter) throw fail(404, 'That suggestion is no longer waiting');
  const [added] = accept ? await copy(null, filter) : [];
  await query('UPDATE teacher_scenes SET suggested = $2 WHERE id = $1', [id, accept ? 'added' : 'declined']);
  return added || null;
}

const suggest = (id, on) => query('UPDATE teacher_scenes SET suggested = $2 WHERE id = $1', [id, on ? 'waiting' : null]);
const remove = id => query('DELETE FROM teacher_scenes WHERE id = $1', [id]);

// --- What the editor offers and checks -----------------------------------------
async function options() {
  const [{ rows: categories }, { rows: apps }] = await Promise.all([
    query('SELECT slug, name, is_blocked_default FROM website_categories ORDER BY LOWER(name)'),
    query(
      `SELECT app_id AS id, MAX(app_name) AS name FROM app_use a JOIN users u ON u.id = a.user_id AND u.role = 'student'
       WHERE day > CURRENT_DATE - 30 GROUP BY app_id ORDER BY SUM(seconds) DESC LIMIT 300`),
  ]);
  // The same app on a Mac and a PC is listed once.
  const seen = new Set();
  const once = apps.map(a => ({ ...a, id: mainId(a.id) })).filter(a => !seen.has(a.id) && seen.add(a.id));
  return { categories, apps: once.filter(a => canBlock(a.id)).sort((a, b) => a.name.localeCompare(b.name)), max: MAX };
}

// Websites on a list that the school's network blocks. Students can have other
// policies, so the class itself checks again for each of them.
async function schoolBlocked(value) {
  const hosts = list(value, 'Websites', MAX.sites).map(v => normalizeSite(v).host).filter(Boolean);
  return blockedBySchool([...new Set(hosts)], await resolveNetworkPolicy());
}

// --- For a class ------------------------------------------------------------------
const NONE = {
  restriction_mode: 'monitor', allowed_domains: [], blocked_domains: [], blocked_categories: [],
  open_urls: [], max_tabs: null, mac_apps: [], filter_id: null, filter_name: null,
};
const modeOf = kind => (kind === 'allow' ? 'focus' : 'block');

// What to store for a class from { filter_id }, or from a restriction_mode with
// its own lists.
async function lessonFields(userId, body) {
  if (body.filter_id) {
    const f = await oneFor(userId, body.filter_id);
    const { kind, ...values } = Object.fromEntries(FIELDS.map(k => [k, f[k]]));
    return { ...values, restriction_mode: modeOf(kind), filter_id: f.id, filter_name: f.name };
  }
  const mode = body.restriction_mode ?? 'focus';
  if (mode === 'monitor') return { ...NONE };
  if (!['focus', 'block'].includes(mode)) throw fail(400, "restriction_mode must be 'focus', 'block' or 'monitor'");
  const { kind, ...values } = await settings({ ...body, kind: mode === 'focus' ? 'allow' : 'block' }, { loose: true });
  return { ...NONE, ...values, restriction_mode: mode };
}

module.exports = {
  visibleTo, oneFor, create, update, remove, copy, importAll, sharesOf, shareWith, setShares,
  answerError, fail, suggest, suggestions, answerSuggestion, options, schoolBlocked, lessonFields,
};
