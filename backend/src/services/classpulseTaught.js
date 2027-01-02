// What was asked in a ClassPulse session. While it runs, that is the lesson itself.
// When it ends, the session keeps a copy, so a teacher can change the lesson for the
// next class without changing the results of the last one.
const { query } = require('../db');
const video = require('./classpulseVideo');

// { title, kind, pages } of a lesson, or null
async function lessonContent(lessonId) {
  if (!lessonId) return null;
  const [{ rows: [lesson] }, { rows: pages }, { rows: questions }, { rows: options }] = await Promise.all([
    query('SELECT title, kind FROM classpulse_lessons WHERE id = $1', [lessonId]),
    query(`SELECT id, position, title, body, image_url, video, website, google_presentation_id FROM classpulse_pages WHERE lesson_id = $1 ORDER BY position`, [lessonId]),
    query(
      `SELECT q.id, q.page_id, q.question_type, q.prompt, q.settings, q.points::float AS points, q.tries, q.off_per_try::float AS off_per_try,
              q.lowest_score::float AS lowest_score, q.at_seconds::float AS at_seconds
       FROM classpulse_questions q JOIN classpulse_pages p ON p.id = q.page_id WHERE p.lesson_id = $1
       ORDER BY q.at_seconds NULLS LAST, q.position`, [lessonId]),
    query(
      `SELECT o.id, o.question_id, o.text, o.is_correct FROM classpulse_question_options o JOIN classpulse_questions q ON q.id = o.question_id
       JOIN classpulse_pages p ON p.id = q.page_id WHERE p.lesson_id = $1 ORDER BY o.position`, [lessonId]),
  ]);
  if (!lesson) return null;
  return {
    ...lesson,
    pages: pages.map(p => ({ ...p, questions: questions.filter(q => q.page_id === p.id)
      .map(({ page_id: _page, ...q }) => ({ ...q, options: options.filter(o => o.question_id === q.id).map(({ question_id: _q, ...o }) => o) })) })),
  };
}

// session: { id, lesson_id, taught }
async function taughtOf(session) {
  if (session.taught) return session.taught;
  const [content, skipped] = await Promise.all([lessonContent(session.lesson_id), video.skipped(session.id)]);
  return { title: null, kind: null, pages: [], ...content, skipped };
}

// Every question in order, with the slide it was on
const questionsOf = taught => taught.pages.flatMap(({ questions, ...page }) => questions.map(q => ({
  ...q, page, right_ids: q.options.filter(o => o.is_correct).map(o => o.id) })));

async function keep(session) {
  const taught = await taughtOf({ ...session, taught: null });
  if (taught.title === null) return; // the lesson is gone already
  await query('UPDATE classpulse_sessions SET taught = $2 WHERE id = $1 AND taught IS NULL', [session.id, JSON.stringify(taught)]);
}

// Sessions from before this existed, or that ended while something went wrong
async function keepEnded() {
  const { rows } = await query("SELECT id, lesson_id FROM classpulse_sessions WHERE status = 'ended' AND taught IS NULL AND lesson_id IS NOT NULL AND NOT is_practice");
  for (const session of rows) await keep(session);
  return rows.length;
}

module.exports = { lessonContent, taughtOf, questionsOf, keep, keepEnded };
