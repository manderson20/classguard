// The pictures staff may need as evidence, in one encrypted file beside each
// scheduled backup. They aren't in the .cgbk itself: that one is built in
// memory and holds the configuration, while these can be gigabytes.
//
// Left out: pictures of blocked pages nobody has looked into. There can be
// very many, and the history already says which page it was.
//
// The files of ClassPulse lessons are in it too (lessonFiles.js), large ones in
// pieces: { lesson_file, part, last } instead of a screenshot's description.
//
// Layout: "CGSHOTS1", salt (16), iv (12), ciphertext, tag (16). Inside, for
// each picture: length of the description (4), description as JSON, picture.
// The picture's length is in the description. Everything is streamed.
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const { once } = require('events');
const { query } = require('../db');
const files  = require('./screenshotFiles');
const lessonFiles = require('./lessonFiles');

const MAGIC   = Buffer.from('CGSHOTS1');
const HEAD    = MAGIC.length + 16 + 12;
const TAG     = 16;
const KEEP    = 2;  // each holds everything, and they can be large
const MAX_TEXT = 1024 * 1024;
const MAX_PICTURE = 20 * 1024 * 1024;
const PIECE = 8 * 1024 * 1024;
const NAME_RE = /^classguard-screenshots-\d{8}T\d{6}Z\.cgshots$/;
const WRONG   = 'Wrong passphrase, or the file is damaged';

const COLUMNS = ['id', 'student_id', 'url', 'page_title', 'trigger', 'trigger_detail', 'file_path', 'file_size', 'ai_flagged',
  'ai_category', 'ai_confidence', 'ai_reasoning', 'reviewed_by', 'reviewed_at', 'created_at', 'risk_score', 'risk_category',
  'status', 'assigned_to', 'resolution_notes', 'resolved_by', 'resolved_at', 'alerted_at', 'repeats', 'last_repeat_at', 'followup_at', 'followups'];
const MATCH_COLUMNS = 'id, screenshot_id, level, source, rule, url, page_title, excerpt, repeats, created_at, last_at';
const PEOPLE  = ['reviewed_by', 'assigned_to', 'resolved_by'];

const deriveKey = (passphrase, salt) => new Promise((resolve, reject) =>
  crypto.scrypt(passphrase, salt, 32, (err, key) => (err ? reject(err) : resolve(key))));

async function* keptScreenshots() {
  let after = null;
  for (;;) {
    const { rows } = await query(
      `SELECT ${COLUMNS.map(c => `s.${c}`).join(', ')}, u.email AS student_email,
              (SELECT json_agg(m) FROM safety_matches m WHERE m.screenshot_id = s.id) AS matches,
              (SELECT json_agg(e ORDER BY e.id) FROM safety_alert_events e WHERE e.screenshot_id = s.id) AS history
       FROM screenshots s JOIN users u ON u.id = s.student_id
       WHERE ($1::uuid IS NULL OR s.id > $1) AND (s.trigger <> 'policy_block' OR s.status <> 'new')
       ORDER BY s.id LIMIT 200`, [after]);
    yield* rows;
    if (rows.length < 200) return;
    after = rows.at(-1).id;
  }
}

// Returns null when there is nothing to keep.
async function create(passphrase, backupDir, { dir = files.SCREENSHOT_DIR, screenshots = keptScreenshots, lessons = lessonFiles.toBackUp } = {}) {
  await fs.promises.mkdir(backupDir, { recursive: true });
  await removeLeftovers(backupDir);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const name = `classguard-screenshots-${stamp}.cgshots`;
  const dest = path.join(backupDir, name);
  const salt = crypto.randomBytes(16);
  const iv   = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', await deriveKey(passphrase, salt), iv);
  const out = fs.createWriteStream(`${dest}.tmp`, { mode: 0o600 });
  const failed = new Promise((_, reject) => out.once('error', reject));
  failed.catch(() => {});
  const write = async (buffer) => { if (!out.write(buffer)) await Promise.race([once(out, 'drain'), failed]); };

  let pictures = 0;
  let alerts = 0; // without a picture
  let missing = 0;
  let fromLessons = 0;
  let room = await files.room(backupDir);
  const add = async (row, picture) => {
    const text = Buffer.from(JSON.stringify({ ...row, bytes: picture.length }));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(text.length);
    room -= text.length + picture.length;
    if (room < 0) throw new Error('The disk is almost full, so the screenshots and lesson files weren\'t backed up');
    await write(cipher.update(Buffer.concat([length, text, picture])));
  };
  try {
    await write(Buffer.concat([MAGIC, salt, iv]));
    for await (const row of screenshots()) {
      const full = files.fullPath(row.file_path, dir);
      const picture = full && await fs.promises.readFile(full).catch(() => null);
      if (!picture && row.file_path) missing += 1;
      // An alert is worth keeping without its picture.
      if (!picture && !row.matches && row.file_path) continue;
      await add(row, picture || Buffer.alloc(0));
      if (picture) pictures += 1; else alerts += 1;
    }
    for (const name of await lessons()) {
      const handle = await fs.promises.open(lessonFiles.place(name, dir)).catch(() => null);
      if (!handle) { missing += 1; continue; }
      try {
        const { size } = await handle.stat();
        for (let at = 0, part = 0; at < size; at += PIECE, part += 1) {
          const piece = Buffer.alloc(Math.min(PIECE, size - at));
          const { bytesRead } = await handle.read(piece, 0, piece.length, at);
          if (bytesRead !== piece.length) throw new Error(`${name} changed while it was backed up`);
          await add({ lesson_file: name, part, last: at + PIECE >= size }, piece);
        }
      } finally { await handle.close(); }
      fromLessons += 1;
    }
    cipher.final();
    out.end(cipher.getAuthTag());
    await Promise.race([once(out, 'close'), failed]);
    if (!pictures && !alerts && !fromLessons) { await fs.promises.rm(`${dest}.tmp`, { force: true }); return null; }
    await fs.promises.rename(`${dest}.tmp`, dest);
  } catch (err) {
    out.destroy();
    await fs.promises.rm(`${dest}.tmp`, { force: true });
    throw err;
  }
  for (const old of list(backupDir).slice(KEEP)) await fs.promises.rm(path.join(backupDir, old.name), { force: true });
  return { name, pictures, lesson_files: fromLessons, missing };
}

// Half files of an upload or a backup that was cut off.
async function removeLeftovers(backupDir) {
  for (const name of await fs.promises.readdir(backupDir)) {
    if (!/^upload-[\d-]+\.tmp$|\.cgshots\.tmp$/.test(name)) continue;
    const file = path.join(backupDir, name);
    const stat = await fs.promises.stat(file).catch(() => null);
    if (stat && Date.now() - stat.mtimeMs > 24 * 3_600_000) await fs.promises.rm(file, { force: true });
  }
}

// Newest first.
function list(backupDir) {
  let names;
  try { names = fs.readdirSync(backupDir).filter(n => NAME_RE.test(n)); } catch { return []; }
  return names.sort().reverse().flatMap(name => {
    try {
      const stat = fs.statSync(path.join(backupDir, name));
      return [{ name, size: stat.size, createdAt: stat.mtime.toISOString() }];
    } catch { return []; }
  });
}

// The decrypted content in pieces. The end throws when anything was changed.
async function* decrypted(handle, key, iv, tag, size) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG });
  decipher.setAuthTag(tag);
  if (size > HEAD + TAG) {
    for await (const piece of handle.createReadStream({ start: HEAD, end: size - TAG - 1, autoClose: false })) yield decipher.update(piece);
  }
  try { decipher.final(); } catch { throw new Error(WRONG); }
}

async function* entries(pieces) {
  let held = Buffer.alloc(0);
  const source = pieces[Symbol.asyncIterator]();
  const take = async (n) => {
    const parts = [held];
    let have = held.length;
    while (have < n) {
      const { value, done } = await source.next();
      if (done) { if (!have) return null; throw new Error(WRONG); }
      parts.push(value);
      have += value.length;
    }
    const all = Buffer.concat(parts);
    held = all.subarray(n);
    return all.subarray(0, n);
  };
  for (;;) {
    const length = await take(4);
    if (!length) return;
    const size = length.readUInt32BE();
    if (size > MAX_TEXT) throw new Error(WRONG);
    const row = JSON.parse((await take(size)).toString());
    if (!(row.bytes >= 0 && row.bytes <= MAX_PICTURE)) throw new Error(WRONG);
    yield { row, picture: row.bytes ? await take(row.bytes) : Buffer.alloc(0) };
  }
}

// Only adds what isn't there, so it's safe on a server in use. Students are
// found by id, or by email when they were added again since.
async function restore(file, passphrase, options) {
  const handle = await fs.promises.open(file); // one and the same file, from the first check to the last picture
  try {
    return await restoreFrom(handle, passphrase, options);
  } finally {
    await handle.close();
  }
}

async function restoreFrom(handle, passphrase, { dir = files.SCREENSHOT_DIR } = {}) {
  const { size } = await handle.stat();
  const head = Buffer.alloc(HEAD);
  const tag  = Buffer.alloc(TAG);
  await handle.read(head, 0, HEAD, 0);
  if (size < HEAD + TAG || !head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('This isn\'t a ClassHawk screenshots file');
  await handle.read(tag, 0, TAG, size - TAG);
  const key = await deriveKey(passphrase, head.subarray(MAGIC.length, MAGIC.length + 16));
  const iv  = head.subarray(MAGIC.length + 16);

  // Checked as a whole before anything is written.
  for await (const _ of decrypted(handle, key, iv, tag, size)); // eslint-disable-line no-unused-vars
  if (await files.room(dir) < size) throw new Error('The disk doesn\'t have enough room for these pictures');

  const result = { restored: 0, already_there: 0, no_student: 0, lesson_files: 0 };
  for await (const { row, picture } of entries(decrypted(handle, key, iv, tag, size))) {
    if (row.lesson_file) {
      const full = lessonFiles.place(row.lesson_file, dir);
      if (!full || await lessonFiles.isThere(row.lesson_file, dir)) continue;
      await fs.promises.mkdir(path.dirname(full), { recursive: true });
      await fs.promises.writeFile(`${full}.part`, picture, { flag: row.part ? 'a' : 'w' });
      if (row.last) { await fs.promises.rename(`${full}.part`, full); result.lesson_files += 1; }
      continue;
    }
    const { rows: [student] } = await query(
      `SELECT id FROM users WHERE id = $1 OR LOWER(email) = LOWER($2) ORDER BY (id = $1) DESC LIMIT 1`, [row.student_id, row.student_email]);
    if (!student) { result.no_student += 1; continue; }
    const { rows: known } = await query('SELECT id FROM users WHERE id = ANY($1)', [PEOPLE.map(p => row[p]).filter(Boolean)]);
    const ids = new Set(known.map(k => k.id));
    for (const p of PEOPLE) if (!ids.has(row[p])) row[p] = null;
    row.student_id = student.id;

    const hadPicture = !picture.length || await files.has(row, dir);
    if (!hadPicture) await files.save(row.file_path, picture, dir);
    const { rowCount } = await query(
      `INSERT INTO screenshots (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map((_, i) => `$${i + 1}`).join(', ')}) ON CONFLICT (id) DO NOTHING`,
      COLUMNS.map(c => row[c] ?? (['repeats', 'followups'].includes(c) ? 0 : null)));
    if (rowCount && row.matches) {
      await query(`INSERT INTO safety_matches (${MATCH_COLUMNS}) SELECT ${MATCH_COLUMNS} FROM json_populate_recordset(NULL::safety_matches, $1) ON CONFLICT (id) DO NOTHING`, [JSON.stringify(row.matches)]);
    }
    if (rowCount && row.history) {
      await query(`INSERT INTO safety_alert_events (screenshot_id, kind, actor_id, actor_name, detail, created_at)
                   SELECT e.screenshot_id, e.kind, u.id, e.actor_name, e.detail, e.created_at
                   FROM json_populate_recordset(NULL::safety_alert_events, $1) e LEFT JOIN users u ON u.id = e.actor_id ORDER BY e.id`, [JSON.stringify(row.history)]);
    }
    if (rowCount || !hadPicture) result.restored += 1; else result.already_there += 1;
  }
  return result;
}

module.exports = { create, restore, list, NAME_RE };
