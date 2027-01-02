// The ClassGuard panel in Google Slides (assets/slides-panel). It keeps a question
// in the presentation, as the alt text of a label beside the slide, so the panel
// never talks to this server. The questions are read here when a presentation is
// brought in or updated, with the same read-only access as its pictures.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { KINDS, WITH_OPTIONS, cleanSettings, cleanPoints, cleanTries } = require('./classpulseAnswers');
const { cleanOptions, saveOptions } = require('./classpulseQuestions');
const { publicUrl } = require('./publicUrl');

const LABEL = 'ClassGuard Question'; // also in Code.gs
const FILES = ['appsscript.json', 'Code.gs', 'Panel.html'];
const DIR = path.join(__dirname, '../assets/slides-panel');

// The files that an administrator puts into Google Apps Script, for this server
async function files() {
  const { url } = await publicUrl();
  let address = null;
  try { address = new URL(url).origin; } catch { /* not set up yet */ }
  if (!address?.startsWith('https://')) return { address: null, files: [] };
  return { address, files: FILES.map(name => ({ name, text: fs.readFileSync(path.join(DIR, name), 'utf8').replace('__ADDRESS__', address) })) };
}

// The question in a slide of the Slides API: null without one, { skip: true } for one
// that can't be used. Anyone who can edit the presentation can write anything here.
function questionOf(slide, drawingAllowed = true) {
  const text = (slide.pageElements || []).find(e => e.title === LABEL)?.description;
  if (!text) return null;
  let q;
  try { q = text.length <= 20_000 ? JSON.parse(text) : null; } catch { q = null; }
  const kind = q?.kind;
  const prompt = typeof q?.prompt === 'string' ? q.prompt.trim().slice(0, 2000) : '';
  if (!prompt || typeof kind !== 'string' || !Object.hasOwn(KINDS, kind) || kind === 'exit_ticket' || (kind === 'draw' && !drawingAllowed)) return { skip: true };
  const options = cleanOptions(kind, (Array.isArray(q.choices) ? q.choices : []).map(c => ({ text: c?.text, is_correct: c?.right === true })));
  if (WITH_OPTIONS.includes(kind) && options.length < 2) return { skip: true };
  const settings = cleanSettings(kind, { answer: q.answer, margin: q.margin, accept: q.accept, markers: q.markers });
  return { kind, prompt, options, settings, points: cleanPoints(kind, q.points, settings), hash: crypto.createHash('sha256').update(text).digest('hex').slice(0, 32) };
}

// Options that were there keep their id: first by their words, the others in order
function withIds(options, old) {
  const left = [...old];
  const found = options.map(o => { const i = left.findIndex(x => x.text === o.text); return i < 0 ? null : left.splice(i, 1)[0].id; });
  return options.map((o, i) => ({ ...o, id: found[i] || left.shift()?.id }));
}

// Brings the question of a page in line with Google Slides, only when it changed
// there. A question that was made in ClassGuard stays as it is. Gives 'changed',
// 'skipped' (the one in Google Slides isn't used) or null.
async function sync(client, pageId, next) {
  const { rows: [now] } = await client.query(
    `SELECT id, question_type, google_hash, settings, points, tries, off_per_try, lowest_score, EXISTS (SELECT 1 FROM classpulse_responses r WHERE r.question_id = q.id) AS answered
     FROM classpulse_questions q WHERE page_id = $1 ORDER BY position LIMIT 1`, [pageId]);
  if (next?.skip) return 'skipped';
  if (!next) {
    if (!now?.google_hash) return null;
    if (now.answered) return 'skipped'; // students' answers belong to it
    await client.query('DELETE FROM classpulse_questions WHERE id = $1', [now.id]);
    return 'changed';
  }
  if (now?.google_hash === next.hash) return null;
  if (now && (!now.google_hash || (now.answered && now.question_type !== next.kind))) return 'skipped';
  let id = now?.id, old = [];
  if (now) {
    // What only ClassGuard can set stays: required, a rubric, tries. So do points, while the panel names none
    const { answer: _a, margin: _m, accept: _c, ...own } = now.question_type === next.kind ? now.settings : {};
    const settings = cleanSettings(next.kind, { ...own, ...next.settings });
    const points = cleanPoints(next.kind, next.points ?? now.points, settings);
    const t = cleanTries(now, points);
    await client.query(
      `UPDATE classpulse_questions SET question_type = $2, prompt = $3, settings = $4, points = $5, google_hash = $6, tries = $7, off_per_try = $8, lowest_score = $9 WHERE id = $1`,
      [id, next.kind, next.prompt, settings, points, next.hash, t.tries, t.off_per_try, t.lowest_score]);
    ({ rows: old } = await client.query('SELECT id, text FROM classpulse_question_options WHERE question_id = $1 ORDER BY position', [id]));
  } else {
    ({ rows: [{ id }] } = await client.query(
      `INSERT INTO classpulse_questions (page_id, question_type, prompt, settings, points, google_hash, position) VALUES ($1, $2, $3, $4, $5, $6, 1) RETURNING id`,
      [pageId, next.kind, next.prompt, next.settings, next.points, next.hash]));
  }
  await saveOptions(client, id, withIds(next.options, old));
  return 'changed';
}

module.exports = { LABEL, files, questionOf, sync };
