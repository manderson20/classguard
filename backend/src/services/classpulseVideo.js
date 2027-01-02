// Questions inside a video. The video stops where the teacher put a question.
//
// Together, it plays on the class screen (PresentSession.jsx), which tells the
// server when it reaches a question and does what the teacher presses. At their own
// pace, every student has a player.
//
// YouTube's terms don't let a page hold a video back for anything else than pressing
// play, cover it, or change its player. So "answer needed" and the like only work with
// a player of our own: uploaded files, and Vimeo videos whose owner has a paid account.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { query } = require('../db');
const events = require('../events');
const { publicUrl } = require('./publicUrl');
const { SCREENSHOT_DIR, room } = require('./screenshotFiles');

const VIDEO_DIR = path.join(SCREENSHOT_DIR, 'classpulse-videos');
const HOSTS = { youtube: ['www.youtube-nocookie.com', 'www.youtube.com'], vimeo: ['player.vimeo.com'] };
const MAX_MB = 2000;
const MAX_SECONDS = 24 * 60 * 60;
const SHOW_RIGHT = ['last_try', 'end', 'never'];

const seconds = value => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.min(MAX_SECONDS, Math.round(n * 10) / 10) : null;
};

// --- What the school allows ----------------------------------------------------------
async function allowed() {
  const { rows } = await query("SELECT key, value FROM settings WHERE key IN ('classpulse_vimeo_allowed', 'classpulse_video_max_mb')");
  const set = Object.fromEntries(rows.map(r => [r.key, r.value]));
  const mb = Number(set.classpulse_video_max_mb ?? 300);
  return { vimeo: set.classpulse_vimeo_allowed === 'true', max_mb: Number.isFinite(mb) ? Math.min(MAX_MB, Math.max(0, mb)) : 300 };
}

// --- Links ------------------------------------------------------------------------------
// { kind, id, hash } of a video, or null
function readLink(link) {
  const text = String(link || '').trim();
  const address = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(address)) return null;
  const { hostname, pathname, searchParams } = new URL(address);
  const host = hostname.replace(/^(www|m|music)\./, '');
  const parts = pathname.split('/').filter(Boolean);
  if (['youtube.com', 'youtube-nocookie.com', 'youtu.be'].includes(host)) {
    const id = host === 'youtu.be' ? parts[0] : ['embed', 'shorts', 'live', 'v'].includes(parts[0]) ? parts[1] : searchParams.get('v');
    return /^[\w-]{11}$/.test(id || '') ? { kind: 'youtube', id } : null;
  }
  if (['vimeo.com', 'player.vimeo.com'].includes(host)) {
    const at = parts.findLastIndex(p => /^\d{5,12}$/.test(p));
    if (at < 0) return null;
    const hash = searchParams.get('h') || parts[at + 1];
    return { kind: 'vimeo', id: parts[at], ...(/^[\da-f]{6,20}$/i.test(hash || '') && { hash }) };
  }
  return null;
}

const pageOf = v => (v.kind === 'youtube' ? `https://www.youtube.com/watch?v=${v.id}` : `https://vimeo.com/${v.id}${v.hash ? `/${v.hash}` : ''}`);

// Its title, and if it may be shown on other websites. When YouTube or Vimeo can't be
// reached from this server, the video is taken as it is. Gives { error } or the video.
async function lookUp(video) {
  const from = video.kind === 'youtube' ? 'https://www.youtube.com/oembed' : 'https://vimeo.com/api/oembed.json';
  let res;
  try {
    const { url } = await publicUrl(); // Vimeo owners can limit a video to websites
    res = await fetch(`${from}?format=json&url=${encodeURIComponent(pageOf(video))}`, { headers: url ? { Referer: url } : {}, signal: AbortSignal.timeout(8000) });
  } catch { return video; }
  const name = video.kind === 'youtube' ? 'YouTube' : 'Vimeo';
  if ([401, 403].includes(res.status)) {
    return { error: `The owner of this video doesn’t let other websites show it. ${video.kind === 'vimeo' ? 'In Vimeo, they can allow your ClassGuard address.' : 'Choose another video.'}` };
  }
  if ([400, 404].includes(res.status)) return { error: `${name} doesn’t have this video, or it is private. Check the link.` };
  const found = res.ok ? await res.json().catch(() => ({})) : {};
  return {
    ...video,
    ...(found.title && { title: String(found.title).slice(0, 200) }),
    ...(seconds(found.duration) && { duration: seconds(found.duration) }),
    // Hiding Vimeo's own controls needs a paid account of the video's owner
    ...(video.kind === 'vimeo' && { own_player: !!found.account_type && !['basic', 'free'].includes(found.account_type) }),
  };
}

const ownPlayer = video => video.kind === 'file' || (video.kind === 'vimeo' && video.own_player === true);

function cleanOptions(options, video) {
  const o = options && typeof options === 'object' ? options : {};
  const strict = ownPlayer(video);
  const limit = Math.round(Number(o.again_limit));
  return {
    again: o.again !== false,
    again_limit: strict && limit >= 1 ? Math.min(20, limit) : null,
    must_answer: strict && o.must_answer === true,
    no_skip: strict && o.no_skip === true,
    show_right: SHOW_RIGHT.includes(o.show_right) ? o.show_right : 'last_try',
  };
}

// --- Files --------------------------------------------------------------------------------
// Looks at the start of a file, and for the kind of video inside it. iPhones record in
// HEVC unless told otherwise, and Chromebooks can't play that.
async function inspect(file) {
  const hash = crypto.createHash('sha256');
  let first = null, tail = Buffer.alloc(0), hevc = false;
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1 << 20 })) {
    first ??= chunk.subarray(0, 16);
    hash.update(chunk);
    const piece = Buffer.concat([tail, chunk]);
    for (let at = piece.indexOf('stsd'); at >= 0 && at + 20 <= piece.length; at = piece.indexOf('stsd', at + 4)) {
      if (['hvc1', 'hev1', 'dvh1'].includes(piece.toString('latin1', at + 16, at + 20))) hevc = true;
    }
    tail = piece.subarray(-20);
  }
  const ext = first?.toString('latin1', 4, 8) === 'ftyp' ? 'mp4' : first?.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) ? 'webm' : null;
  if (!ext) return { error: 'This isn’t an MP4 or WebM video.' };
  if (hevc) return { error: 'Chromebooks can’t play this kind of video (HEVC). On an iPhone or iPad, choose Settings > Camera > Formats > Most Compatible and record it again, or save the video as MP4 (H.264).' };
  return { name: `${hash.digest('hex')}.${ext}` };
}

// The same video in two lessons is one file
async function keepFile(upload, original) {
  const { name, error } = await inspect(upload);
  if (error) return { error };
  await fs.promises.rename(upload, path.join(VIDEO_DIR, name));
  await fs.promises.utimes(path.join(VIDEO_DIR, name), new Date(), new Date()); // see sweep()
  return { kind: 'file', file: name, title: String(original || 'Video').replace(/\.\w{2,5}$/, '').slice(0, 200) };
}

async function hasRoom(bytes) {
  await fs.promises.mkdir(VIDEO_DIR, { recursive: true });
  return await room(VIDEO_DIR) > bytes;
}

const pathOf = video => (/^[\da-f]{64}\.(mp4|webm)$/.test(video?.file || '') ? path.join(VIDEO_DIR, video.file) : null);

// Files that no lesson uses any more, and uploads that broke off. Not new ones: a
// lesson may be about to use them.
async function sweep() {
  const files = await fs.promises.readdir(VIDEO_DIR).catch(() => []);
  if (!files.length) return 0;
  const { rows } = await query("SELECT DISTINCT video->>'file' AS file FROM classpulse_pages WHERE video->>'kind' = 'file'");
  const used = new Set(rows.map(r => r.file));
  let gone = 0;
  for (const name of files.filter(f => !used.has(f))) {
    const full = path.join(VIDEO_DIR, name);
    const stat = await fs.promises.stat(full).catch(() => null);
    if (stat?.isFile() && Date.now() - stat.mtimeMs > 86_400_000) { await fs.promises.unlink(full).catch(() => {}); gone += 1; }
  }
  return gone;
}

// A video tag can't send who is signed in, so its address carries a key for this one
// page. It stays the same for half a day, or the browser would load the video again.
const WINDOW = 12 * 60 * 60 * 1000;
const keyFor = (pageId, window) => `${window}.${crypto.createHmac('sha256', config.jwt.secret).update(`classpulse-video:${pageId}:${window}`).digest('base64url')}`;
function mayWatch(pageId, key) {
  const now = Math.floor(Date.now() / WINDOW);
  return [now, now - 1].some(w => {
    const right = Buffer.from(keyFor(pageId, w)), got = Buffer.from(String(key || ''));
    return right.length === got.length && crypto.timingSafeEqual(right, got);
  });
}

// What a player needs. off: the school doesn't allow where it comes from.
async function forPlayer(page) {
  const { file: _file, ...video } = page.video;
  if (video.kind === 'vimeo' && !(await allowed()).vimeo) return { kind: 'vimeo', title: video.title, off: true, options: cleanOptions(video.options, video) };
  return {
    ...video,
    own_player: ownPlayer(video),
    options: cleanOptions(video.options, video),
    ...(video.kind === 'file' && { src: `/api/v1/classpulse/slide-video/${page.id}?key=${keyFor(page.id, Math.floor(Date.now() / WINDOW))}` }),
  };
}

// --- Together, on the class screen --------------------------------------------------------
async function runOf(sessionId, pageId) {
  const { rows: [run] } = await query(
    `SELECT question_id, playing, at_seconds::float AS at, command, passed, asked, blocked,
            COALESCE(screen_at > now() - INTERVAL '25 seconds', false) AS screen
     FROM classpulse_video_runs WHERE session_id = $1 AND page_id = $2`, [sessionId, pageId]);
  return run || { question_id: null, playing: false, at: 0, command: { n: 0 }, passed: [], asked: [], blocked: false, screen: false };
}

// The question that is open, null when none is, or undefined for a slide without a video
// or at students' own pace, where every question is open.
async function openQuestion(session, pageId) {
  if (session.mode === 'student_paced') return undefined;
  const { rows: [page] } = await query(
    `SELECT r.question_id FROM classpulse_pages p LEFT JOIN classpulse_video_runs r ON r.page_id = p.id AND r.session_id = $1
     WHERE p.id = $2 AND p.video IS NOT NULL`, [session.id, pageId]);
  return page && page.question_id;
}

const changed = sessionId => events.emit('classpulse:run_changed', { sessionId });

// Where "the last part" starts: the question before this one
async function partBefore(pageId, questionId) {
  const { rows: [part] } = await query(
    `SELECT q.at_seconds::float AS until, (SELECT MAX(b.at_seconds)::float FROM classpulse_questions b WHERE b.page_id = q.page_id
              AND (q.at_seconds IS NULL OR b.at_seconds < q.at_seconds)) AS since
     FROM classpulse_questions q WHERE q.id = $1 AND q.page_id = $2`, [questionId, pageId]);
  return { from: part?.since || 0, until: part?.until ?? null };
}

// What the teacher presses: 'play', 'pause', 'again' or 'skip'. What the class screen
// tells: 'reached' a question, where it is ('at'), or that the browser wants a click
// first ('blocked'). Gives { error } when it isn't possible.
async function control(session, { page_id: pageId, action, question_id: questionId, at, playing }) {
  const { rows: [page] } = await query('SELECT id FROM classpulse_pages WHERE id::text = $1 AND lesson_id = $2 AND video IS NOT NULL', [String(pageId), session.lesson_id]);
  if (!page) return { error: 'Video not found' };
  if (session.mode === 'student_paced') return { error: 'Students watch at their own pace' };
  await query('INSERT INTO classpulse_video_runs (session_id, page_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [session.id, page.id]);
  const where = [session.id, page.id];
  const set = (sql, ...values) => query(`UPDATE classpulse_video_runs r SET ${sql} WHERE r.session_id = $1 AND r.page_id = $2`, [...where, ...values]);
  const next = "jsonb_build_object('n', (r.command->>'n')::int + 1, 'do', $3::text)";

  if (action === 'play' || action === 'skip') {
    // A question that was skipped doesn't count for anyone
    await set(`playing = true, command = ${next}, question_id = NULL,
      passed = CASE WHEN r.question_id IS NULL THEN r.passed ELSE array_append(r.passed, r.question_id) END,
      asked = CASE WHEN $4 THEN array_remove(r.asked, r.question_id) ELSE r.asked END`, 'play', action === 'skip');
    await query('DELETE FROM classpulse_slide_runs WHERE session_id = $1 AND page_id = $2', where);
  } else if (action === 'pause') {
    await set(`playing = false, command = ${next}`, 'pause');
  } else if (action === 'again') {
    const now = await runOf(session.id, page.id);
    if (!now.question_id) return { error: 'No question is open' };
    await set(`playing = true, command = ${next} || $4`, 'again', await partBefore(page.id, now.question_id));
  } else if (action === 'reached') {
    const { rowCount } = await query(
      `UPDATE classpulse_video_runs r SET question_id = q.id, playing = false, at_seconds = COALESCE($4, r.at_seconds), screen_at = now(), asked = array_append(array_remove(r.asked, q.id), q.id)
       FROM classpulse_questions q WHERE r.session_id = $1 AND r.page_id = $2 AND q.page_id = $2 AND q.id::text = $3 AND r.question_id IS NULL AND NOT q.id = ANY(r.passed)`,
      [...where, String(questionId), seconds(at)]);
    if (!rowCount) return {};
    await query('DELETE FROM classpulse_slide_runs WHERE session_id = $1 AND page_id = $2', where);
    await query('UPDATE classpulse_sessions SET shown_response_id = NULL WHERE id = $1', [session.id]);
  } else if (action === 'at' || action === 'blocked') {
    const { rows: [before] } = await query('SELECT playing, blocked, screen_at > now() - INTERVAL \'25 seconds\' AS screen FROM classpulse_video_runs WHERE session_id = $1 AND page_id = $2', where);
    const blocked = action === 'blocked';
    await set('playing = $3, blocked = $4, at_seconds = COALESCE($5, r.at_seconds), screen_at = now()', playing === true && !blocked, blocked, seconds(at));
    if (before.screen && before.playing === (playing === true && !blocked) && before.blocked === blocked) return {};
  } else return { error: 'Unknown action' };
  changed(session.id);
  return {};
}

// --- At their own pace ----------------------------------------------------------------------
async function progressOf(sessionId, pageId, studentId) {
  const { rows: [mine] } = await query(
    'SELECT at_seconds::float AS at, passed, again FROM classpulse_video_progress WHERE session_id = $1 AND page_id = $2 AND student_id = $3', [sessionId, pageId, studentId]);
  return mine || { at: 0, passed: [], again: {} };
}

// Where a student is, which questions they went past, and when they watch a part again
async function saveProgress(session, studentId, { page_id: pageId, at, passed, again }) {
  const { rows: [page] } = await query(
    `SELECT p.id, p.video, ARRAY(SELECT q.id::text FROM classpulse_questions q WHERE q.page_id = p.id) AS questions
     FROM classpulse_pages p WHERE p.id::text = $1 AND p.lesson_id = $2 AND p.video IS NOT NULL`, [String(pageId), session.lesson_id]);
  if (!page) return { error: 'Video not found' };
  const went = (Array.isArray(passed) ? passed : []).filter(id => page.questions.includes(id));
  const part = page.questions.includes(again) ? again : null;
  const { again: may, again_limit: limit } = cleanOptions(page.video.options, page.video);
  if (part && !may) return { error: 'This video can’t be watched again' };
  const { rows: [saved] } = await query(
    `INSERT INTO classpulse_video_progress AS v (session_id, page_id, student_id, at_seconds, passed, again)
     VALUES ($1, $2, $3, COALESCE($4::numeric, 0), $5, CASE WHEN $6::text IS NULL THEN '{}'::jsonb ELSE jsonb_build_object($6::text, 1) END)
     ON CONFLICT (session_id, page_id, student_id) DO UPDATE SET
       at_seconds = COALESCE($4::numeric, v.at_seconds),
       passed = ARRAY(SELECT DISTINCT unnest(v.passed || $5::uuid[])),
       again = CASE WHEN $6::text IS NULL THEN v.again ELSE v.again || jsonb_build_object($6::text, COALESCE((v.again->>$6)::int, 0) + 1) END
     WHERE $6::text IS NULL OR $7::int IS NULL OR COALESCE((v.again->>$6)::int, 0) < $7
     RETURNING passed, again`, [session.id, page.id, studentId, seconds(at), went, part, limit]);
  return saved || { error: 'You watched this part as often as you can' };
}

// Who was asked a question and didn't answer it: [{ question_id, student_id }].
// That counts as 0. A question that the teacher skipped isn't among them.
async function skipped(sessionId) {
  const { rows } = await query(
    `SELECT q.id AS question_id, w.student_id FROM classpulse_sessions s
     JOIN classpulse_pages p ON p.lesson_id = s.lesson_id AND p.video IS NOT NULL
     JOIN classpulse_questions q ON q.page_id = p.id
     JOIN classpulse_session_students w ON w.session_id = s.id AND w.student_id IS NOT NULL
     LEFT JOIN classpulse_video_runs r ON r.session_id = s.id AND r.page_id = p.id
     LEFT JOIN classpulse_video_progress v ON v.session_id = s.id AND v.page_id = p.id AND v.student_id = w.student_id
     WHERE s.id = $1 AND (q.id = ANY(v.passed) OR (q.id = ANY(r.asked) AND (r.question_id IS DISTINCT FROM q.id OR s.status = 'ended')))
       AND NOT EXISTS (SELECT 1 FROM classpulse_responses a WHERE a.session_id = s.id AND a.question_id = q.id AND a.student_id = w.student_id)`, [sessionId]);
  return rows;
}

// The YouTube and Vimeo videos of a lesson that students open on their own devices
async function toOpen(sessionId) {
  const { rows } = await query(
    `SELECT DISTINCT p.video->>'kind' AS kind, p.video->>'id' AS id FROM classpulse_sessions s JOIN classpulse_pages p ON p.lesson_id = s.lesson_id
     WHERE s.id = $1 AND s.mode = 'student_paced' AND p.video->>'kind' IN ('youtube', 'vimeo')`, [sessionId]);
  if (!rows.length || (rows.some(v => v.kind === 'vimeo') && !(await allowed()).vimeo)) return rows.filter(v => v.kind === 'youtube');
  return rows;
}

module.exports = { HOSTS, VIDEO_DIR, seconds, allowed, readLink, lookUp, ownPlayer, cleanOptions, inspect, keepFile, hasRoom, pathOf, sweep, keyFor, mayWatch, forPlayer, runOf, openQuestion, control, progressOf, saveProgress, skipped, toOpen };
