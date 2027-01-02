// Keeps the pictures of screenshots on every server. Their rows travel with
// the database, the pictures themselves are files, so each server looks every
// minute for pictures it doesn't have and asks another server for them.
//
// It works in both directions: a standby asks the primary, and a primary that
// was a standby before asks the others for what it didn't copy in time.
// These pictures can be evidence, so one is only removed when its row was
// deleted (table screenshot_deletions), never because it is unknown here.
const fs    = require('fs');
const { pool }   = require('../db');
const config     = require('../config');
const files      = require('./screenshotFiles');
const { findPrimary } = require('./primaryNode');
const { callServer, NotReady } = require('./clusterLink');

const RUN_MS       = 45_000;            // it starts again every minute
const PAUSE_MS     = 20;                // between two pictures, to go easy on the disks
const RESCAN_MS    = 6 * 3_600_000;     // look at every picture again
const RECENT       = "NOW() - INTERVAL '15 minutes'";
const BATCH        = 500;
const MAX_WAIT_MIN = 24 * 60;

// Known here between runs: id -> { row, tries, next, gone }
let missing = new Map();
let scannedAt = 0;
let running = false;
let problem = null;
let finished = false; // one full look done since the start

async function scan(full, dir) {
  const seen = new Set();
  let after = null;
  for (;;) {
    const { rows } = await pool.query(
      `SELECT id, file_path, file_size FROM screenshots
       WHERE ($1::uuid IS NULL OR id > $1) AND file_path IS NOT NULL ${full ? '' : `AND created_at > ${RECENT}`}
       ORDER BY id LIMIT ${BATCH}`, [after]);
    for (const row of rows) {
      if (await files.has(row, dir)) continue;
      seen.add(row.id);
      if (!missing.has(row.id)) missing.set(row.id, { row, tries: 0, next: 0, gone: false });
    }
    if (rows.length < BATCH) break;
    after = rows.at(-1).id;
  }
  // Found again, or its student was deleted.
  if (full) for (const id of missing.keys()) if (!seen.has(id)) missing.delete(id);
}

// On every server. A restored screenshot has its row again, and stays.
async function removeDeleted(full, dir) {
  const { rows } = await pool.query(
    `SELECT file_path FROM screenshot_deletions d
     WHERE NOT EXISTS (SELECT 1 FROM screenshots s WHERE s.file_path = d.file_path) ${full ? '' : `AND deleted_at > ${RECENT}`}`);
  for (const { file_path } of rows) {
    const picture = files.fullPath(file_path, dir);
    if (picture) await fs.promises.unlink(picture).catch((err) => { if (err.code !== 'ENOENT') throw err; });
  }
}

async function sources() {
  const { rows: [{ standby }] } = await pool.query('SELECT pg_is_in_recovery() AS standby');
  if (standby) {
    const primary = await findPrimary();
    return primary ? [primary] : [];
  }
  const { rows } = await pool.query(
    `SELECT node_id, hostname, api_url FROM nodes
     WHERE node_id <> $1 AND is_active AND api_url IS NOT NULL AND last_seen > NOW() - INTERVAL '5 minutes'`, [config.node.id]);
  return rows.map(node => ({ request: options => callServer(node, options) }));
}

// The picture, or null when that server doesn't have it either.
async function fetchFrom(source, row) {
  const res = await source.request({
    path: `/api/v1/backup/screenshot-files/${row.id}`, responseType: 'arraybuffer', timeout: 30_000,
    maxContentLength: 20 * 1024 * 1024, validateStatus: () => true,
  }).catch((err) => { throw err instanceof NotReady ? err : new Error(`The other server can't be reached (${err.code || err.message})`); });
  const body = Buffer.from(res.data || '');
  if (res.status === 404) {
    if (body.toString().includes('"missing":true')) return null;
    throw new Error('The other server runs an older version of ClassHawk');
  }
  if (res.status !== 200) throw new Error(`The other server answered with error ${res.status}`);
  if (row.file_size != null && body.length !== row.file_size) throw new Error('A picture arrived incomplete');
  return body;
}

async function copyMissing({ dir = files.SCREENSHOT_DIR, from = sources } = {}) {
  if (running) return;
  running = true;
  try {
    const full = Date.now() - scannedAt > RESCAN_MS;
    await scan(full, dir);
    if (full) scannedAt = Date.now();
    finished = true;
    await removeDeleted(full, dir);

    const due = [...missing].filter(([, m]) => m.next <= Date.now());
    if (!missing.size) problem = null;
    if (!due.length) return;
    const servers = await from();
    if (!servers.length) { problem = 'No other server to copy from can be reached'; return; }

    const until = Date.now() + RUN_MS;
    problem = null;
    for (const [id, m] of due) {
      if (Date.now() > until) break;
      await new Promise(done => setTimeout(done, PAUSE_MS));
      if (await files.room(dir) < (m.row.file_size || 0)) {
        problem = 'The disk of this server is almost full';
        break;
      }
      let failed = null;
      let picture = null;
      for (const server of servers) {
        try {
          picture = await fetchFrom(server, m.row);
          if (picture) break;
        } catch (err) {
          failed = err.message;
        }
      }
      if (picture) {
        await files.save(m.row.file_path, picture, dir);
        missing.delete(id);
        continue;
      }
      m.gone = !failed;
      m.tries += 1;
      m.next = Date.now() + Math.min(2 ** m.tries, MAX_WAIT_MIN) * 60_000;
      if (failed) { problem = failed; break; } // the same would happen with the next one
    }
  } catch (err) {
    problem = err.message;
  } finally {
    running = false;
  }
}

// What a standby tells the primary with its heartbeat. Null until it has
// looked once. `gone` are pictures no server has any more.
async function status() {
  if (!finished) return null;
  const { rows: [{ total }] } = await pool.query('SELECT COUNT(file_path)::int AS total FROM screenshots');
  const gone = [...missing.values()].filter(m => m.gone).length;
  return { total, gone, missing: missing.size - gone, problem };
}

// Lesson files (lessonFiles.js) are copied on their own, and reported the same way.
async function noteLessonFiles(nodeId, s) {
  const kept = { total: count(s.total), missing: count(s.missing), gone: count(s.gone), problem: s.problem ? String(s.problem).slice(0, 300) : null };
  await pool.query(
    `INSERT INTO screenshot_copies (node_id, lesson_files, lesson_files_since) VALUES ($1, $2, CASE WHEN $3 THEN NOW() END)
     ON CONFLICT (node_id) DO UPDATE SET lesson_files = EXCLUDED.lesson_files, updated_at = NOW(),
       lesson_files_since = CASE WHEN $3 THEN COALESCE(screenshot_copies.lesson_files_since, NOW()) END`, [nodeId, kept, kept.missing > 0]);
}

const count = value => Math.min(Math.max(0, Math.trunc(Number(value)) || 0), 2_000_000_000);

async function noteStatus(nodeId, s) {
  await pool.query(
    `INSERT INTO screenshot_copies (node_id, total, missing, gone, problem, missing_since)
     VALUES ($1, $2, $3, $4, $5, CASE WHEN $3 > 0 THEN NOW() END)
     ON CONFLICT (node_id) DO UPDATE SET total = EXCLUDED.total, missing = EXCLUDED.missing, gone = EXCLUDED.gone,
       problem = EXCLUDED.problem, updated_at = NOW(),
       missing_since = CASE WHEN EXCLUDED.missing > 0 THEN COALESCE(screenshot_copies.missing_since, NOW()) END`,
    [nodeId, count(s.total), count(s.missing), count(s.gone), s.problem ? String(s.problem).slice(0, 300) : null]);
}

// Screenshots and lesson files a standby is still missing after an hour. Null without a standby.
async function behind() {
  const { rows: [r] } = await pool.query(
    `SELECT COUNT(*)::int AS servers,
            COALESCE(SUM(c.missing) FILTER (WHERE c.missing_since < NOW() - INTERVAL '1 hour'), 0)::int
            + COALESCE(SUM((c.lesson_files->>'missing')::int) FILTER (WHERE c.lesson_files_since < NOW() - INTERVAL '1 hour'), 0)::int AS pictures
     FROM screenshot_copies c JOIN nodes n ON n.node_id = c.node_id AND n.is_active AND n.ha_role = 'standby'`);
  return r.servers ? r.pictures : null;
}

// For tests: forget what is known between runs.
function reset() { missing = new Map(); scannedAt = 0; problem = null; finished = false; }

module.exports = { sources, copyMissing, status, noteStatus, noteLessonFiles, behind, reset };
