// ClassPulse "Import from Google Slides" — reads the requesting TEACHER's own
// deck via domain-wide delegation (subject = teacher email; scopes
// presentations.readonly + drive.readonly, see google.js's setup header) and
// converts each slide to a PNG stored on the screenshots volume. Slides
// become pictures, and teachers add questions to them. Each page remembers its
// slide, so that the lesson can be updated after the deck changes. Questions that
// were added in Google Slides come along (slidesPanel.js).

const fs   = require('fs');
const path = require('path');
const crypto = require('crypto');
const { google } = require('googleapis');
const { getImpersonatedAuth } = require('./google');
const { query, withTransaction } = require('../db');
const panel = require('./slidesPanel');
const { drawingAllowed } = require('./classpulseQuestions');

const SLIDES_SCOPES = ['https://www.googleapis.com/auth/presentations.readonly'];
const DRIVE_SCOPES  = ['https://www.googleapis.com/auth/drive.readonly'];

// Rides the existing screenshots volume so images survive container
// rebuilds without a compose change. Node-local, like screenshots — an HA
// standby won't have these files until a shared-storage story exists.
const SLIDE_IMAGE_DIR = path.join(
  process.env.SCREENSHOT_DIR || path.join(__dirname, '../../screenshots'),
  'classpulse-slides'
);
fs.mkdirSync(SLIDE_IMAGE_DIR, { recursive: true });

// Keeps a single import bounded (one thumbnail
// API call + one image download per slide).
const MAX_SLIDES = 75;

// List the teacher's own Slides decks, newest-modified first.
async function listPresentations(teacherEmail, search = '') {
  const auth  = await getImpersonatedAuth(DRIVE_SCOPES, teacherEmail);
  const drive = google.drive({ version: 'v3', auth });

  let q = "mimeType='application/vnd.google-apps.presentation' and trashed=false";
  if (search) {
    // Drive's q syntax: backslashes escape first, then single quotes — the
    // reverse order (or quotes alone) lets a term ending in \ break out.
    const term = String(search).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    q += ` and name contains '${term}'`;
  }
  const res = await drive.files.list({
    q,
    orderBy: 'modifiedTime desc',
    pageSize: 20,
    fields: 'files(id, name, modifiedTime, thumbnailLink)',
  });
  return res.data.files || [];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Resolve a lesson's image directory with an explicit containment check —
// lessonId is validated as a UUID first, and the resolved path must stay
// inside SLIDE_IMAGE_DIR (path.resolve + startsWith is the barrier CodeQL's
// path-injection query recognizes; the regex alone is not).
function resolveLessonDir(lessonId) {
  // 'ready': slides that staff saved for everyone (readySlides.js)
  if (lessonId !== 'ready' && !UUID_RE.test(String(lessonId))) throw new Error('Invalid lesson id');
  const dir = path.resolve(SLIDE_IMAGE_DIR, String(lessonId));
  if (!dir.startsWith(SLIDE_IMAGE_DIR + path.sep)) throw new Error('Invalid lesson id');
  return dir;
}
// PNG magic bytes — the only file type the Slides thumbnail API produces.
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

async function slidesFor(teacherEmail) {
  return google.slides({ version: 'v1', auth: await getImpersonatedAuth(SLIDES_SCOPES, teacherEmail) });
}

async function readDeck(slides, presentationId) {
  const { data } = await slides.presentations.get({ presentationId, fields: 'title,slides(objectId,pageElements(title,description))' });
  const ids = (data.slides || []).map(s => s.objectId);
  if (!ids.length) throw new Error('That presentation has no slides');
  if (ids.length > MAX_SLIDES) throw new Error(`This presentation has ${ids.length} slides, and ${MAX_SLIDES} is the most. Split it into parts.`);
  const drawing = await drawingAllowed();
  return { title: data.title, ids, questions: new Map(data.slides.map(s => [s.objectId, panel.questionOf(s, drawing)])) };
}

async function slidePicture(slides, presentationId, pageObjectId) {
  const thumb = await slides.presentations.pages.getThumbnail({
    presentationId, pageObjectId, 'thumbnailProperties.thumbnailSize': 'LARGE', // 1600px wide
  });
  const resp = await fetch(thumb.data.contentUrl);
  if (!resp.ok) throw new Error(`Slide image download failed (HTTP ${resp.status})`);
  const picture = Buffer.from(await resp.arrayBuffer());
  if (picture.length > MAX_IMAGE_BYTES) throw new Error('A slide image is too large');
  if (!picture.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('Google sent something else than a slide image');
  return picture;
}

const addPage = async (client, lessonId, position, presentationId, slideId, picture) => (await client.query(
  `INSERT INTO classpulse_pages (lesson_id, position, content_type, image_url, google_presentation_id, google_slide_id)
   VALUES ($1, $2, 'content', $3, $4, $5) RETURNING *`,
  [lessonId, position, saveLessonImage(lessonId, picture, 'png'), presentationId, slideId])).rows[0];

// Every picture is downloaded before anything is saved: if Google fails halfway,
// the lesson stays as it was.
async function importPresentation(teacherEmail, presentationId, lessonId, slides) {
  slides ||= await slidesFor(teacherEmail);
  const { title, ids, questions } = await readDeck(slides, presentationId);
  const pictures = [];
  for (const id of ids) pictures.push(await slidePicture(slides, presentationId, id));

  const skipped = [];
  const pages = await withTransaction(async (client) => {
    const { rows: [{ last }] } = await client.query(
      'SELECT COALESCE(MAX(position), 0)::int AS last FROM classpulse_pages WHERE lesson_id = $1', [lessonId]);
    const created = [];
    for (const [i, id] of ids.entries()) {
      const page = await addPage(client, lessonId, last + i + 1, presentationId, id, pictures[i]);
      if (await panel.sync(client, page.id, questions.get(id)) === 'skipped') skipped.push(page.position);
      created.push(page);
    }
    await client.query(
      'UPDATE classpulse_lessons SET google_presentation_id = $2, updated_at = now() WHERE id = $1', [lessonId, presentationId]);
    return created;
  });
  return { title, imported: pages.length, skipped, pages };
}

// Brings a lesson up to date with the presentations it came from. Each slide gets
// its new picture and keeps its questions, and a new slide comes after the one it
// follows in Google Slides. Slides that are gone there stay in the lesson, because
// they may have questions: they are returned, for the teacher to decide.
async function updateFromGoogle(teacherEmail, lessonId, slides) {
  const { rows: pages } = await query('SELECT * FROM classpulse_pages WHERE lesson_id = $1 ORDER BY position', [lessonId]);
  const { rows: [lesson] } = await query('SELECT google_presentation_id AS deck FROM classpulse_lessons WHERE id = $1', [lessonId]);
  const decks = [...new Set(pages.map(p => p.google_presentation_id).filter(Boolean))];
  // Before 0.82.0 a lesson only remembered its last presentation, not which slide is which.
  const old = decks.length ? [] : pages.filter(p => p.image_url);
  if (!decks.length && lesson?.deck && old.length) decks.push(lesson.deck);
  if (!decks.length) throw Object.assign(new Error('This lesson has no slides from Google Slides'), { status: 409 });

  slides ||= await slidesFor(teacherEmail);
  const work = [];
  for (const deck of decks) {
    const { ids, questions } = await readDeck(slides, deck);
    if (old.length) {
      if (old.length !== ids.length) {
        throw Object.assign(new Error('This lesson came from an older version of ClassGuard, and its slides no longer match the presentation one to one. Add the presentation again under Add Slide.'), { status: 409 });
      }
      old.forEach((p, i) => Object.assign(p, { google_presentation_id: deck, google_slide_id: ids[i] }));
    }
    for (const id of ids) work.push({ deck, id, picture: await slidePicture(slides, deck, id), question: questions.get(id) });
  }

  const same = page => {
    const abs = page.image_url && resolveSlideImagePath(page.image_url);
    return abs && fs.existsSync(abs) ? fs.readFileSync(abs) : null;
  };
  const order = [...pages];
  let changed = 0, added = 0, asked = 0;
  const skipped = [];
  await withTransaction(async (client) => {
    let before = null; // the slide before this one in the presentation
    for (const { deck, id, picture, question } of work) {
      if (before?.google_presentation_id !== deck) before = null;
      let page = order.find(p => p.google_presentation_id === deck && p.google_slide_id === id);
      if (page) {
        const now = !same(page)?.equals(picture);
        const file = now ? saveLessonImage(lessonId, picture, 'png') : page.image_url;
        await client.query('UPDATE classpulse_pages SET image_url = $2, google_presentation_id = $3, google_slide_id = $4 WHERE id = $1', [page.id, file, deck, id]);
        if (now) changed += 1;
      } else {
        // At a place nobody has yet; the order is saved below
        page = await addPage(client, lessonId, -1 - added, deck, id, picture);
        added += 1;
        const first = order.findIndex(p => p.google_presentation_id === deck);
        order.splice(before ? order.indexOf(before) + 1 : Math.max(first, 0), 0, page);
      }
      const did = await panel.sync(client, page.id, question);
      if (did === 'changed') asked += 1;
      if (did === 'skipped') skipped.push(page);
      before = page;
    }
    if (added) {
      const ids = order.map(p => p.id);
      const place = offset => client.query(
        `UPDATE classpulse_pages p SET position = $2 + o.nth FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, nth) WHERE p.id = o.id`, [ids, offset]);
      await place(1_000_000); // out of the way first: two pages can't share a place
      await place(0);
    }
    await client.query('UPDATE classpulse_lessons SET updated_at = now() WHERE id = $1', [lessonId]);
  });
  const gone = pages.filter(p => p.google_slide_id && !work.some(w => w.deck === p.google_presentation_id && w.id === p.google_slide_id));
  return { changed, added, questions: asked, skipped: skipped.map(p => order.indexOf(p) + 1), gone: gone.map(p => ({ id: p.id, number: order.indexOf(p) + 1 })) };
}

// Absolute path for serving a stored slide image; null if the stored value
// escapes the slides dir (defense-in-depth — values are server-generated).
function resolveSlideImagePath(relPath) {
  const base = path.dirname(SLIDE_IMAGE_DIR); // the screenshots volume root
  const abs  = path.resolve(base, relPath);
  if (!abs.startsWith(SLIDE_IMAGE_DIR + path.sep)) return null;
  return abs;
}

// Save an uploaded image buffer for a lesson (direct graphics/diagram upload
// on content pages — same storage + serving path as imported slides).
function saveLessonImage(lessonId, buffer, ext) {
  if (!['png', 'jpg'].includes(ext)) throw new Error('Unsupported image type');
  const lessonDir = resolveLessonDir(lessonId);
  fs.mkdirSync(lessonDir, { recursive: true });
  const fileName = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(lessonDir, fileName), buffer);
  return path.join('classpulse-slides', lessonId, fileName);
}

// For a copied lesson. Null if the picture is gone.
function copyLessonImage(relPath, lessonId) {
  const abs = resolveSlideImagePath(relPath);
  if (!abs || !fs.existsSync(abs)) return null;
  return saveLessonImage(lessonId, fs.readFileSync(abs), abs.endsWith('.jpg') ? 'jpg' : 'png');
}

module.exports = { listPresentations, importPresentation, updateFromGoogle, resolveSlideImagePath, saveLessonImage, copyLessonImage };
