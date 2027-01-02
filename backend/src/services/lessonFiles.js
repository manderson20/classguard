// The files of ClassPulse lessons: slide pictures, sounds and uploaded videos. They are in
// the screenshots volume, and only the server that took an upload has them at first.
// Like the screenshots (screenshotCopies.js), every server looks each minute for what
// it doesn't have and gets it from another one, so lessons work after a switch too.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { query } = require('../db');
const files = require('./screenshotFiles');
const { sources } = require('./screenshotCopies');
const { NotReady } = require('./clusterLink');

const SLIDES = 'classpulse-slides', VIDEOS = 'classpulse-videos', SOUNDS = 'classpulse-audio';
const OURS = /^classpulse-(slides\/[\w-]+\/[\w-]+\.(png|jpg)|videos\/[\da-f]{64}\.(mp4|webm)|audio\/[\da-f]{64}\.(mp3|m4a|wav))$/;
const isVideo = name => name.startsWith(`${VIDEOS}/`);
const byContent = name => !name.startsWith(`${SLIDES}/`); // named after what is in it
const RUN_MS = 45_000; // it starts again every minute; a large video may take longer
const MAX_WAIT_MIN = 24 * 60;
const DAY = 86_400_000;

// Every file that a lesson uses, and the slide pictures of lessons as they were taught,
// as their places in the volume.
async function used() {
  const { rows } = await query(
    `SELECT image_url AS name FROM classpulse_pages WHERE image_url IS NOT NULL
     UNION SELECT '${VIDEOS}/' || (video->>'file') FROM classpulse_pages WHERE video->>'kind' = 'file'
     UNION SELECT '${SOUNDS}/' || (audio->>'file') FROM classpulse_pages WHERE audio IS NOT NULL
     UNION SELECT image_url FROM classpulse_ready_slides WHERE image_url IS NOT NULL
     UNION SELECT page->>'image_url' FROM classpulse_sessions, jsonb_array_elements(taught->'pages') page WHERE page->>'image_url' IS NOT NULL`);
  return rows.map(r => r.name).filter(name => OURS.test(name));
}

const place = (name, dir) => (OURS.test(name) ? files.fullPath(name, dir) : null);
const isThere = async (name, dir) => !!(await fs.promises.stat(place(name, dir)).catch(() => null))?.isFile();

// --- Copies -----------------------------------------------------------------------------
let waiting = new Map(); // name -> { tries, next, gone }
let running = false, problem = null, finished = false;

// true, or false when that server doesn't have it either.
async function fetchFrom(source, name, dir) {
  const res = await source.request({
    path: `/api/v1/backup/lesson-files?name=${encodeURIComponent(name)}`, responseType: 'stream', timeout: 30_000, validateStatus: () => true,
  }).catch((err) => { throw err instanceof NotReady ? err : new Error(`The other server can't be reached (${err.code || err.message})`); });
  if (res.status !== 200) {
    res.data.destroy();
    if (res.status === 404 && res.headers['x-missing']) return false;
    throw new Error(res.status === 404 ? 'The other server runs an older version of ClassGuard' : `The other server answered with error ${res.status}`);
  }
  const size = Number(res.headers['content-length']);
  if (await files.room(dir) < size) { res.data.destroy(); throw new Error('The disk of this server is almost full'); }
  const full = place(name, dir), hash = crypto.createHash('sha256');
  let got = 0;
  await fs.promises.mkdir(path.dirname(full), { recursive: true });
  try {
    await pipeline(res.data, new Transform({ transform(chunk, _, done) { got += chunk.length; hash.update(chunk); done(null, chunk); } }),
      fs.createWriteStream(`${full}.part`), { signal: AbortSignal.timeout(30 * 60_000) });
    if (got !== size || (byContent(name) && hash.digest('hex') !== path.parse(name).name)) throw new Error('A lesson file arrived incomplete');
    await fs.promises.rename(`${full}.part`, full);
  } catch (err) {
    await fs.promises.rm(`${full}.part`, { force: true });
    throw err;
  }
  return true;
}

async function copyMissing({ dir = files.SCREENSHOT_DIR, from = sources } = {}) {
  if (running) return;
  running = true;
  try {
    const missing = [];
    for (const name of await used()) if (!(await isThere(name, dir))) missing.push(name);
    // Pictures first, so that a large video doesn't hold them up
    missing.sort((a, b) => isVideo(a) - isVideo(b));
    waiting = new Map(missing.map(name => [name, waiting.get(name) || { tries: 0, next: 0, gone: false }]));
    finished = true;
    if (!missing.length) problem = null;
    const due = missing.filter(name => waiting.get(name).next <= Date.now());
    if (!due.length) return;
    const servers = await from();
    if (!servers.length) { problem = 'No other server to copy from can be reached'; return; }

    const until = Date.now() + RUN_MS;
    problem = null;
    for (const name of due) {
      if (Date.now() > until) break;
      let failed = null, done = false;
      for (const server of servers) {
        try {
          done = await fetchFrom(server, name, dir);
          if (done) break;
        } catch (err) { failed = err.message; }
      }
      if (done) { waiting.delete(name); continue; }
      const file = waiting.get(name);
      file.gone = !failed;
      file.tries += 1;
      file.next = Date.now() + Math.min(2 ** file.tries, MAX_WAIT_MIN) * 60_000;
      if (failed) { problem = failed; break; } // the same would happen with the next one
    }
  } catch (err) {
    problem = err.message;
  } finally {
    running = false;
  }
}

// What a standby tells the primary with its heartbeat. Null until it has looked once.
async function status() {
  if (!finished) return null;
  const gone = [...waiting.values()].filter(f => f.gone).length;
  return { total: (await used()).length, missing: waiting.size - gone, gone, problem };
}

// Each server removes what no lesson uses any more, and uploads that broke off. Not
// new files: a lesson may be about to use them, or this server's copy of the database
// doesn't know it yet.
async function sweep(dir = files.SCREENSHOT_DIR) {
  const keep = new Set(await used());
  const found = async (top, deep) => (await fs.promises.readdir(path.join(dir, top), { recursive: deep }).catch(() => [])).map(f => `${top}/${f}`);
  let gone = 0;
  for (const name of [...await found(SLIDES, true), ...await found(VIDEOS, false), ...await found(SOUNDS, false)].filter(f => !keep.has(f))) {
    const full = files.fullPath(name, dir);
    const stat = await fs.promises.stat(full).catch(() => null);
    if (stat?.isFile() && Date.now() - stat.mtimeMs > DAY) { await fs.promises.unlink(full).catch(() => {}); gone += 1; }
  }
  return gone;
}

// --- In backups ------------------------------------------------------------------------
const videosKept = async () => (await query("SELECT 1 FROM settings WHERE key = 'backup_classpulse_videos' AND value = 'true'")).rows.length > 0;
const toBackUp = async () => { const all = await used(); return await videosKept() ? all : all.filter(name => !isVideo(name)); };

// For Backup & Restore: how much there is on this server.
async function space() {
  const sum = { pictures: { count: 0, bytes: 0 }, videos: { count: 0, bytes: 0, included: await videosKept() } };
  for (const name of await used()) {
    const stat = await fs.promises.stat(place(name)).catch(() => null);
    if (!stat) continue;
    const kind = sum[isVideo(name) ? 'videos' : 'pictures'];
    kind.count += 1;
    kind.bytes += stat.size;
  }
  return sum;
}

function reset() { waiting = new Map(); problem = null; finished = false; } // for tests

module.exports = { used, place, isThere, copyMissing, status, sweep, toBackUp, space, reset };
