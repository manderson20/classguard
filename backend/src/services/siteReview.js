// Checks websites nobody has categorized when a student opens one, blocks the
// clearly bad ones, and keeps the list a person reviews (Policies & Safety >
// Site Review). The scoring itself is in siteCheck.js.
//
// Blocking saves a category (source "auto") for the site, so the DNS filter
// blocks it the same way as any categorized site, and adds the site to the
// block list each student's extension already downloads, which also works at
// home. A policy that doesn't block the category isn't affected.
const { randomUUID } = require('crypto');
const { query, withTransaction } = require('../db');
const redis = require('../redis');
const { resolvePolicy, invalidatePolicy } = require('./policyResolver');
const { effectiveCategories, refreshCachedDomains } = require('./categoryImport');
const { getCategoryForDomain } = require('./categoryLookup');
const { under, normalizeSite, suggestFromName, leaveOutReason } = require('./siteSuggest');
const { serverDomains, categoryOptions } = require('./siteListImport');
const { lookupSite } = require('./siteLookup');
const { decide, termsFor, LEVELS } = require('./siteCheck');
const { blockedSites } = require('./blockedSites');
const policyLevels = require('./policyLevels');
const { siteRule, districtBlock } = require('./siteRules');
const { isBlocklisted } = require('./categoryLookup');
const { unblurredFor } = require('./pictureExceptions');
const { isOn } = require('./dryRun');
const { locationOf } = require('./studentLocation');
const { SCHOOL_SERVICES, SHARED_HOSTS } = require('../data/siteHints');

// How sure the image check must be before it blurs a picture, from 0 to 1.
const IMAGE_LEVELS = { careful: 0.95, balanced: 0.85, strict: 0.6 };
const IMAGE_REPORTS_PER_DAY = 200; // per student, so a tampered device can't flood the list

const RECHECK_DAYS = 14;   // before a site that looked fine is checked again
const CLEAR_KEEP_DAYS = 30;
const LOCK_SECONDS = 60;   // one device checks a site at a time
const lockKey = host => `classguard:site-check:${host}`;
const askKey  = id => `classguard:site-check:ask:${id}`;

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

async function getSettings() {
  const { rows } = await query(
    `SELECT key, value FROM settings WHERE key IN ('site_check_enabled', 'site_check_level', 'image_check_enabled', 'image_check_level')`);
  const s = Object.fromEntries(rows.map(r => [r.key, r.value]));
  return {
    enabled: s.site_check_enabled !== 'false',
    level: Object.hasOwn(LEVELS, s.site_check_level) ? s.site_check_level : 'balanced',
    imagesEnabled: s.image_check_enabled !== 'false',
    imageLevel: Object.hasOwn(IMAGE_LEVELS, s.image_check_level) ? s.image_check_level : 'balanced',
  };
}

// Changes only what is given.
async function saveSettings(changes) {
  const next = { ...await getSettings(), ...changes };
  const { enabled, level, imagesEnabled, imageLevel } = next;
  if (typeof enabled !== 'boolean' || !Object.hasOwn(LEVELS, level)
      || typeof imagesEnabled !== 'boolean' || !Object.hasOwn(IMAGE_LEVELS, imageLevel)) {
    throw fail(400, 'Choose on or off, and how strict to be');
  }
  await query(
    `INSERT INTO settings (key, value)
     VALUES ('site_check_enabled', $1), ('site_check_level', $2), ('image_check_enabled', $3), ('image_check_level', $4)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [String(enabled), level, String(imagesEnabled), imageLevel]);
  return { enabled, level, imagesEnabled, imageLevel };
}

// What a student's extension needs to blur pornographic pictures, sent with
// their policy. null turns it off: the policy doesn't block Adult Content, or
// passive mode is on. skip: sites where pictures are left alone for everyone.
// unblurred: true, or the sites where this student sees every picture (they are
// still covered in screenshots). canAsk: whether students can ask for a site.
async function imageCheckFor(policy, studentId) {
  const { imagesEnabled, imageLevel } = await getSettings();
  if (!imagesEnabled || !policy?.blockedCategories?.includes('adult') || await isOn(studentId)) return null;
  const [{ own }, { rows }, unblurred, { rows: [who] }] = await Promise.all([
    serverDomains(), query('SELECT host FROM site_reviews WHERE NOT blur_images ORDER BY decided_at DESC LIMIT 1000'),
    unblurredFor(studentId), query(`SELECT value FROM settings WHERE key = 'unblock_requests_who'`),
  ]);
  return {
    threshold: IMAGE_LEVELS[imageLevel], skip: [...own, ...rows.map(r => r.host)],
    unblurred, canAsk: (who?.value || 'all') === 'all',
  };
}

// A student's device blurred pictures on a site, so a person has to look at
// it, whatever category it has. It never blocks the site by itself: the report
// comes from the student's device. A site someone allowed comes back once, the
// first time a picture is blurred there.
async function recordImageHit({ studentId, url, images, score, ip }) {
  const { host } = normalizeSite(url);
  const count = Math.min(Math.max(parseInt(images, 10) || 1, 1), 500);
  const percent = Math.round(Number(score) * 100);
  const rules = await imageCheckFor(await resolvePolicy(studentId, await locationOf(ip)), studentId);
  if (!host || !rules || !(Number(score) >= rules.threshold && percent <= 100)) return { recorded: false };
  // Blocking a search engine or a whole shared host isn't something to offer.
  if (rules.unblurred === true) return { recorded: false };
  if ([...rules.skip, ...rules.unblurred, ...SCHOOL_SERVICES].some(d => under(host, d)) || SHARED_HOSTS.includes(host)) return { recorded: false };

  const key = `classguard:image-hits:${studentId}`;
  const n = await redis.incr(key);
  if (n === 1) await redis.expire(key, 24 * 60 * 60);
  if (n > IMAGE_REPORTS_PER_DAY) throw fail(429, 'Too many reports today');

  let page = null;
  try { page = new URL(url).pathname.slice(0, 500); } catch { /* the host is enough */ }
  const reopen = `(sr.status = 'clear' OR (sr.status = 'allowed' AND sr.image_flagged_at IS NULL))`;
  await query(
    `INSERT INTO site_reviews AS sr (host, status, category_id, score, student_id, image_hits, image_score, image_page, image_flagged_at)
     VALUES ($1, 'review', (SELECT id FROM website_categories WHERE slug = 'adult'), $2, $3, $4, $2, $5, NOW())
     ON CONFLICT (host) DO UPDATE SET
       status      = CASE WHEN ${reopen} THEN 'review' ELSE sr.status END,
       category_id = CASE WHEN ${reopen} THEN EXCLUDED.category_id ELSE sr.category_id END,
       score       = CASE WHEN ${reopen} THEN EXCLUDED.score ELSE GREATEST(sr.score, EXCLUDED.score) END,
       decided_by  = CASE WHEN ${reopen} THEN NULL ELSE sr.decided_by END,
       decided_at  = CASE WHEN ${reopen} THEN NULL ELSE sr.decided_at END,
       student_id  = COALESCE(sr.student_id, EXCLUDED.student_id),
       image_hits  = sr.image_hits + EXCLUDED.image_hits,
       image_score = GREATEST(sr.image_score, EXCLUDED.image_score),
       image_page  = COALESCE(sr.image_page, EXCLUDED.image_page),
       image_flagged_at = COALESCE(sr.image_flagged_at, NOW()),
       last_seen_at = NOW()`,
    [host, percent, studentId, count, page]);
  return { recorded: true };
}

// Which sites are never checked, and which are never blocked without a person.
async function protection(host, policy) {
  const { allowed, own } = await serverDomains();
  const all = [...allowed, ...(policy.resolvedAllowDomains || []).map(d => d.toLowerCase())];
  if ([...own, ...all, ...SCHOOL_SERVICES].some(d => under(host, d)) || SHARED_HOSTS.includes(host)) return { skip: true };
  return { reviewOnly: !!leaveOutReason(host, { allowed: all, own }) };
}

// A student opened a page. Returns what their extension should do:
//   { block }           leave the page, the site is blocked
//   { check }           look the page over and send the result to checkSite()
//   { screenshot }      the site is waiting for review and has no picture yet
//   { off: true }       the site check is turned off
async function onVisit({ studentId, hostname, category, ip }) {
  const { host } = normalizeSite(hostname);
  if (!host) return {};
  if (!(await getSettings()).enabled) return { off: true };
  const policy = await resolvePolicy(studentId, await locationOf(ip));
  // In a lesson, lockdown or restriction only sites staff chose can open.
  if (policy.mode !== 'standard') return {};

  if (category) {
    if (!policy.blockedCategories.includes(category)) return {};
    if (siteRule(host, policy) === 'allow' && !await districtBlock(host, policy, { isBlocklisted, category: async () => category })) return {};
    if (await isOn(studentId)) return {};
    return (await blockedSites(policy.blockedCategories, host)).length ? { block: { host } } : {};
  }

  if ((await protection(host, policy)).skip) return {};
  const { rows: [known] } = await query(
    `UPDATE site_reviews sr SET visits = visits + 1, last_seen_at = NOW() WHERE host = $1
     RETURNING status, screenshot_id, image_flagged_at, checked_at > NOW() - make_interval(days => $2) AS recent,
               (SELECT slug FROM website_categories wc WHERE wc.id = sr.category_id) AS slug`, [host, RECHECK_DAYS]);
  // No picture of a site that had pornography blurred: the check may have missed some.
  if (known?.status === 'review') return known.screenshot_id || known.image_flagged_at ? {} : { screenshot: { host, slug: known.slug } };
  if (known && (known.status !== 'clear' || known.recent)) return {};

  const id = randomUUID();
  if (!(await redis.set(lockKey(host), id, 'EX', LOCK_SECONDS, 'NX'))) return {};
  await redis.set(askKey(id), JSON.stringify({ host, studentId }), 'EX', LOCK_SECONDS);
  const terms = await termsForPolicy(policy);
  return { check: { id, host, terms: terms.map(t => t.term) } };
}

async function termsForPolicy(policy) {
  const { rows } = await query('SELECT keyword, category FROM content_keywords WHERE is_active = true');
  return termsFor(policy.blockedCategories, rows);
}

async function countLinks(hosts) {
  const clean = [...new Set((Array.isArray(hosts) ? hosts : []).slice(0, 100).map(h => normalizeSite(h).host).filter(Boolean))];
  const counts = {};
  for (const slug of await Promise.all(clean.map(h => getCategoryForDomain(h)))) if (slug) counts[slug] = (counts[slug] || 0) + 1;
  return counts;
}

const words = v => (Array.isArray(v) ? v.filter(w => typeof w === 'string').slice(0, 300) : []);

// The student's device looked the page over. id is from onVisit(): only the
// student who was asked may answer, once, and the site is the one we asked
// about, never one the device names (this server is about to visit it). Returns { action: 'block' | 'review' | 'none', host, slug }.
async function checkSite({ studentId, id, page = {}, ip, lookup = lookupSite }) {
  const asked = /^[0-9a-f-]{36}$/.test(id) ? JSON.parse(await redis.get(askKey(id))) : null;
  if (asked?.studentId !== studentId) throw fail(409, 'This site isn’t being checked by this device');
  await redis.del(askKey(id));
  const { host } = asked;
  const [policy, settings] = await Promise.all([locationOf(ip).then(place => resolvePolicy(studentId, place)), getSettings()]);
  const { skip, reviewOnly } = await protection(host, policy);
  if (skip || !settings.enabled || policy.mode !== 'standard') return { action: 'none' };

  const [terms, links] = await Promise.all([termsForPolicy(policy), countLinks(page.links)]);
  const evidence = {
    host, links, terms, reviewOnly, level: settings.level, categories: policy.blockedCategories,
    address: suggestFromName(host),
    page: {
      title: String(page.title || '').slice(0, 300), rating: String(page.rating || '').slice(0, 60),
      password: page.password === true, head: words(page.head), body: words(page.body),
    },
  };
  let result = decide(evidence);
  // Reading the home page can take seconds, so skip it when the address settles it.
  if (result.status !== 'blocked') result = decide({ ...evidence, home: await lookup(host) });
  if (result.status === 'blocked' && await isOn(studentId)) {
    result = { ...result, status: 'review', reasons: [...result.reasons, 'Passive Mode is on, so it wasn’t blocked'] };
  }

  const clear = result.status === 'clear';
  const { rowCount } = await query(
    `INSERT INTO site_reviews (host, status, category_id, score, reasons, student_id)
     VALUES ($1, $2, (SELECT id FROM website_categories WHERE slug = $3), $4, $5, $6)
     ON CONFLICT (host) DO UPDATE SET status = EXCLUDED.status, category_id = EXCLUDED.category_id, score = EXCLUDED.score,
       reasons = EXCLUDED.reasons, student_id = EXCLUDED.student_id, checked_at = NOW()
     WHERE site_reviews.decided_at IS NULL AND (site_reviews.image_flagged_at IS NULL OR EXCLUDED.status <> 'clear')`,
    [host, result.status, result.slug, result.score, JSON.stringify(result.reasons), clear ? null : studentId]);
  if (!rowCount || clear) return { action: 'none' }; // a person decided in the meantime, or nothing found

  if (result.status === 'blocked') {
    // Confidence below the downloaded lists (90), so they win if they add it later.
    await query(
      `INSERT INTO domain_categories (domain, category_id, source, confidence)
       SELECT $1, id, 'auto', 80 FROM website_categories WHERE slug = $2
       ON CONFLICT (domain, category_id) DO NOTHING`, [host, result.slug]);
    await refreshCachedDomains([host]);
    policyLevels.forget();
    await invalidatePolicy(studentId);
    return { action: 'block', host, slug: result.slug };
  }
  return { action: 'review', host, slug: result.slug };
}

// Ties a screenshot to the site it was taken for. Returns the suspected
// category, or null if that site isn't waiting for one.
async function attachScreenshot({ host: rawHost, url, screenshotId }) {
  const { host } = normalizeSite(rawHost);
  if (!host || normalizeSite(url).host !== host) return null;
  const { rows: [row] } = await query(
    `UPDATE site_reviews sr SET screenshot_id = $2 WHERE host = $1 AND status = 'review' AND screenshot_id IS NULL
     RETURNING (SELECT slug FROM website_categories wc WHERE wc.id = sr.category_id) AS slug`, [host, screenshotId]);
  return row?.slug || null;
}

async function list({ status = 'review', page = 1, withStudents = false }) {
  if (!['review', 'blocked', 'allowed'].includes(status)) throw fail(400, 'Unknown status');
  const limit = 25;
  const offset = (Math.max(1, parseInt(page, 10) || 1) - 1) * limit;
  const [{ rows }, { rows: totals }] = await Promise.all([
    query(
      `SELECT sr.id, sr.host, sr.status, sr.score, sr.reasons, sr.visits, sr.first_seen_at, sr.last_seen_at, sr.decided_at,
              sr.image_hits, sr.image_score, sr.image_page, sr.blur_images,
              wc.slug AS category, wc.name AS category_name, d.full_name AS decided_by_name,
              sr.screenshot_id, s.full_name AS student_name, sr.student_id
       FROM site_reviews sr
       LEFT JOIN website_categories wc ON wc.id = sr.category_id
       LEFT JOIN users d ON d.id = sr.decided_by
       LEFT JOIN users s ON s.id = sr.student_id
       WHERE sr.status = $1
       ORDER BY ${status === 'review' ? 'sr.score DESC, sr.last_seen_at DESC' : 'COALESCE(sr.decided_at, sr.checked_at) DESC'}
       LIMIT $2 OFFSET $3`, [status, limit, offset]),
    query(`SELECT status, COUNT(*)::int AS n FROM site_reviews WHERE status <> 'clear' GROUP BY status`),
  ]);
  const counts = { review: 0, blocked: 0, allowed: 0, ...Object.fromEntries(totals.map(t => [t.status, t.n])) };
  if (!withStudents) for (const r of rows) for (const k of ['screenshot_id', 'student_name', 'student_id', 'image_page']) delete r[k];
  return { results: rows, counts, pageSize: limit };
}

async function pendingCount() {
  const { rows: [{ n }] } = await query(`SELECT COUNT(*)::int AS n FROM site_reviews WHERE status = 'review'`);
  return n;
}

// Only categories that something blocks: any other would leave the site open.
async function blockCategories() {
  return (await categoryOptions())
    .filter(c => c.blocked_default || c.blocked_by.length)
    .map(({ slug, name }) => ({ slug, name }));
}

// A person's decision. It is kept, and the site isn't checked again. Pictures
// are still checked, unless blurImages is false.
async function review(id, { action, category, blurImages = true, userId }) {
  if (!['block', 'allow'].includes(action)) throw fail(400, 'action must be block or allow');
  if (typeof blurImages !== 'boolean') throw fail(400, 'blurImages must be true or false');
  if (action === 'block' && !(await blockCategories()).some(c => c.slug === category)) {
    throw fail(400, 'Choose a category that a policy blocks');
  }
  const host = await withTransaction(async (client) => {
    const { rows: [row] } = await client.query('SELECT host, status FROM site_reviews WHERE id = $1 FOR UPDATE', [id]);
    if (!row) throw fail(404, 'That site is no longer in the list');
    // Clears our own block, and a category set by hand for the same site. A
    // site that isn't blocked here keeps the category someone gave it.
    await client.query(`DELETE FROM domain_categories WHERE domain = $1 AND (source = 'auto' OR (is_override AND $2))`,
      [row.host, action === 'block' || row.status === 'blocked']);
    if (action === 'block') {
      await client.query(
        `INSERT INTO domain_categories (domain, category_id, source, confidence, is_override)
         SELECT $1, id, 'manual', 100, true FROM website_categories WHERE slug = $2
         ON CONFLICT (domain, category_id) DO UPDATE SET source = 'manual', confidence = 100, is_override = true`, [row.host, category]);
    }
    await client.query(
      `UPDATE site_reviews SET status = $2, decided_by = $3, decided_at = NOW(), blur_images = $5,
              category_id = COALESCE((SELECT id FROM website_categories WHERE slug = $4), category_id)
       WHERE id = $1`, [id, action === 'block' ? 'blocked' : 'allowed', userId, action === 'block' ? category : null, action === 'block' || blurImages]);
    return row.host;
  });
  await refreshCachedDomains([host]);
  // A downloaded list may hold the site too, and that still applies.
  const listed = action === 'allow' ? (await effectiveCategories([host])).get(host) : null;
  return { host, still_listed_as: listed?.slug || null };
}

async function removeOldClear() {
  await query(`DELETE FROM site_reviews WHERE status = 'clear' AND last_seen_at < NOW() - make_interval(days => $1)`, [CLEAR_KEEP_DAYS]);
}

module.exports = { getSettings, saveSettings, imageCheckFor, recordImageHit, onVisit, checkSite, attachScreenshot, list, pendingCount, blockCategories, review, removeOldClear };
