// Share Slides as Notes: after a ClassPulse lesson, students can look back at the
// slides that the teacher picked. Never questions, answers or results.
const fs = require('fs');
const PDFDocument = require('pdfkit');
const { query } = require('../db');
const { taughtOf } = require('./classpulseTaught');
const { CLASS } = require('./gradebook');
const { resolveSlideImagePath } = require('./googleSlides');

const INK = ['#dc2626', '#1d4ed8', '#16803c', '#ea7a0c', '#0f172a']; // as on the slides
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const FIELDS = `s.id, s.lesson_id, s.class_id, s.taught, s.started_at, l.title, ${CLASS} AS class_name, n.page_ids, n.with_ink, n.google_link, n.shared_at`;
const FROM = `FROM classpulse_sessions s LEFT JOIN classpulse_notes n ON n.session_id = s.id
  LEFT JOIN classpulse_lessons l ON l.id = s.lesson_id LEFT JOIN classes c ON c.id = s.class_id WHERE NOT s.is_practice AND COALESCE(s.taught->>'kind', l.kind) IS DISTINCT FROM 'cards'`;

// Of the whole class, so that who was absent gets them too. And who joined with a code.
const MINE = `n.session_id IS NOT NULL AND (EXISTS (SELECT 1 FROM class_members m WHERE m.class_id = s.class_id AND m.student_id = $1)
  OR EXISTS (SELECT 1 FROM classpulse_session_students j WHERE j.session_id = s.id AND j.student_id = $1))`;
const STAFF = `(s.teacher_id = $1 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $1))`;

// For a student, only what is shared
const forStudent = async (userId, id) => (UUID.test(id) ? (await query(`SELECT ${FIELDS} ${FROM} AND ${MINE} AND s.id = $2`, [userId, id])).rows[0] || null : null);
const forStaff = async ({ userId, every }, id) => (UUID.test(id) ? (await query(`SELECT ${FIELDS} ${FROM} AND ${STAFF} AND s.id = $2`, [userId, id, every])).rows[0] || null : null);

const listFor = async userId => (await query(
  `SELECT s.id, COALESCE(s.taught->>'title', l.title) AS title, ${CLASS} AS class_name, s.started_at ${FROM} AND ${MINE} ORDER BY s.started_at DESC LIMIT 50`, [userId])).rows;

// What teachers wrote to this student beside a score, once the lesson is over
async function feedbackFor(userId) {
  const { rows } = await query(
    `SELECT g.note, g.graded_at AS at, s.taught->>'title' AS title, ${CLASS} AS class_name, q->>'prompt' AS prompt
     FROM classpulse_scores g JOIN classpulse_sessions s ON s.id = g.session_id AND s.status = 'ended' LEFT JOIN classes c ON c.id = s.class_id
     CROSS JOIN LATERAL jsonb_array_elements(s.taught->'pages') p CROSS JOIN LATERAL jsonb_array_elements(p->'questions') q
     WHERE g.student_id = $1 AND g.note IS NOT NULL AND q->>'id' = g.question_id::text AND g.graded_at > now() - interval '30 days'
     ORDER BY g.graded_at DESC LIMIT 20`, [userId]);
  return rows;
}

const deckOf = taught => taught.pages.find(p => p.google_presentation_id)?.google_presentation_id || null;
const isEmpty = p => !p.image_url && !p.body && !p.title;

async function inkOf(sessionId) {
  const { rows } = await query('SELECT page_id, items FROM classpulse_ink WHERE session_id = $1', [sessionId]);
  return new Map(rows.map(r => [r.page_id, r.items]));
}

// What the teacher chooses from. A slide with a question and nothing else starts unchecked.
async function setup(session) {
  const [taught, ink] = [await taughtOf(session), await inkOf(session.id)];
  return {
    shared: session.page_ids ? { at: session.shared_at, page_ids: session.page_ids, with_ink: session.with_ink, google_link: session.google_link } : null,
    class_name: session.class_name, title: taught.title, has_google: !!deckOf(taught),
    pages: taught.pages.map(p => ({ id: p.id, title: p.title, body: p.body, image_url: p.image_url, video: !!p.video, ink: ink.get(p.id) || [], question_only: !p.image_url && !p.body && p.questions.length > 0 })),
  };
}

// Gives an error text or null
async function share(session, { page_ids: pageIds, with_ink: withInk, google_link: link }, by) {
  const taught = await taughtOf(session);
  const chosen = taught.pages.filter(p => Array.isArray(pageIds) && pageIds.includes(p.id) && !isEmpty(p)).map(p => p.id);
  if (!chosen.length) return 'Choose at least one slide';
  await query(
    `INSERT INTO classpulse_notes (session_id, page_ids, with_ink, google_link, shared_by) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (session_id) DO UPDATE SET page_ids = EXCLUDED.page_ids, with_ink = EXCLUDED.with_ink, google_link = EXCLUDED.google_link, shared_by = EXCLUDED.shared_by`,
    [session.id, chosen, withInk !== false, link === true && !!deckOf(taught), by]);
  return null;
}
const stop = id => query('DELETE FROM classpulse_notes WHERE session_id = $1', [id]);

// As students see them
async function read(session) {
  const taught = await taughtOf(session);
  const ink = session.with_ink ? await inkOf(session.id) : new Map();
  return {
    id: session.id, title: taught.title || 'Lesson', class_name: session.class_name, started_at: session.started_at,
    google_url: session.google_link && deckOf(taught) ? `https://docs.google.com/presentation/d/${encodeURIComponent(deckOf(taught))}/preview` : null,
    pages: taught.pages.filter(p => session.page_ids.includes(p.id)).map(p => ({ id: p.id, title: p.title, body: p.body, image_url: p.image_url, ink: ink.get(p.id) || [] })),
  };
}

// The file of a slide's picture. shared: only slides that students may see.
async function picture(session, pageId, { shared }) {
  if (shared && !session.page_ids.includes(pageId)) return null;
  const page = (await taughtOf(session)).pages.find(p => p.id === pageId);
  const file = page?.image_url && resolveSlideImagePath(page.image_url);
  return file && fs.existsSync(file) ? file : null;
}

const WIDTH = 960;
async function pdf(session) {
  const notes = await read(session);
  const doc = new PDFDocument({ autoFirstPage: false, info: { Title: notes.title } });
  const done = new Promise((resolve, reject) => { const parts = []; doc.on('data', d => parts.push(d)); doc.on('end', () => resolve(Buffer.concat(parts))); doc.on('error', reject); });
  for (const p of notes.pages) {
    const file = p.image_url && resolveSlideImagePath(p.image_url);
    let image = null;
    try { image = file && fs.existsSync(file) ? doc.openImage(file) : null; } catch { /* a damaged picture leaves a white sheet */ }
    const high = image ? WIDTH * image.height / image.width : WIDTH * 9 / 16;
    doc.addPage({ size: [WIDTH, high], margin: 0 });
    if (image) doc.image(image, 0, 0, { width: WIDTH, height: high });
    else {
      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(34).text(p.title || '', 60, 60, { width: WIDTH - 120 });
      doc.font('Helvetica').fontSize(20).text(p.body || '', { width: WIDTH - 120, height: Math.max(20, high - doc.y - 30), ellipsis: true });
    }
    const scale = WIDTH / 1000;
    for (const item of p.ink) {
      const color = INK[item.c] || INK[4];
      if (item.t) { doc.fillColor(color).font('Helvetica-Bold').fontSize(36 * scale).text(item.t, item.x * scale, (item.y - 18) * scale, { lineBreak: false }); continue; }
      const points = item.p.length === 2 ? [...item.p, ...item.p] : item.p;
      doc.lineWidth(7 * scale).lineCap('round').lineJoin('round').strokeColor(color).moveTo(points[0] * scale, points[1] * scale);
      for (let i = 2; i < points.length; i += 2) doc.lineTo(points[i] * scale, points[i + 1] * scale);
      doc.stroke();
    }
  }
  doc.end();
  return { name: notes.title, file: await done };
}

module.exports = { forStudent, forStaff, listFor, feedbackFor, setup, share, stop, read, picture, pdf };
