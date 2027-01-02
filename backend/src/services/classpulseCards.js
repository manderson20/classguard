// Flashcards: a ClassPulse lesson of the kind 'cards'. Students mark each card as
// known or not, and can write or draw an example that the teacher puts on the card.
const { query, withTransaction } = require('../db');
const events = require('../events');
const { readAnswer } = require('./classpulseAnswers');

const MAX_CARDS = 200;
const side = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
// A language as browsers name it, such as es or en-US
const language = value => (/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(value || '') ? value : null);

const cardsOf = async lessonId => (await query(
  'SELECT id, term, meaning FROM classpulse_cards WHERE lesson_id = $1 ORDER BY position', [lessonId])).rows;

// The cards of a set as the teacher sent them. One that has its id stays the same
// card, so that what students know about it is kept.
async function saveCards(lessonId, sent) {
  const cards = (Array.isArray(sent) ? sent : []).slice(0, MAX_CARDS)
    .map(c => ({ id: c?.id, term: side(c?.term, 200), meaning: side(c?.meaning, 500) })).filter(c => c.term || c.meaning);
  await withTransaction(async client => {
    const { rows } = await client.query('SELECT id FROM classpulse_cards WHERE lesson_id = $1 FOR UPDATE', [lessonId]);
    const left = new Set(rows.map(r => r.id));
    for (const [i, card] of cards.entries()) {
      if (left.delete(card.id)) await client.query('UPDATE classpulse_cards SET position = $2, term = $3, meaning = $4 WHERE id = $1', [card.id, i + 1, card.term, card.meaning]);
      else await client.query('INSERT INTO classpulse_cards (lesson_id, position, term, meaning) VALUES ($1, $2, $3, $4)', [lessonId, i + 1, card.term, card.meaning]);
    }
    if (left.size) await client.query('DELETE FROM classpulse_cards WHERE id = ANY($1)', [[...left]]);
    await client.query('UPDATE classpulse_lessons SET updated_at = now() WHERE id = $1', [lessonId]);
  });
  return cardsOf(lessonId);
}

// How many students knew each card the last time the class practiced the set.
async function lastTime(lessonId) {
  const { rows: [last] } = await query(
    `SELECT s.id, s.started_at, (SELECT COUNT(DISTINCT person)::int FROM classpulse_card_progress WHERE session_id = s.id) AS students
     FROM classpulse_sessions s WHERE s.lesson_id = $1 AND NOT s.is_practice
       AND EXISTS (SELECT 1 FROM classpulse_card_progress WHERE session_id = s.id)
     ORDER BY s.started_at DESC LIMIT 1`, [lessonId]);
  if (!last) return null;
  const { rows } = await query('SELECT card_id, COUNT(*) FILTER (WHERE known)::int AS known FROM classpulse_card_progress WHERE session_id = $1 GROUP BY card_id', [last.id]);
  return { at: last.started_at, students: last.students, known: Object.fromEntries(rows.map(r => [r.card_id, r.known])) };
}

// What a student's page needs: every card, what they marked, and the examples on it.
async function forStudent(session, studentId) {
  const [cards, { rows: progress }, { rows: examples }, { rows: [lesson] }, { rows: [{ nth }] }] = await Promise.all([
    cardsOf(session.lesson_id),
    query('SELECT card_id, known FROM classpulse_card_progress WHERE session_id = $1 AND person = $2', [session.id, studentId]),
    query('SELECT card_id, words, drawing, shown, person = $2 AS mine FROM classpulse_card_examples WHERE session_id = $1 ORDER BY created_at', [session.id, studentId]),
    query('SELECT term_language, meaning_language FROM classpulse_lessons WHERE id = $1', [session.lesson_id]),
    query('SELECT COUNT(*)::int AS nth FROM classpulse_session_students WHERE session_id = $1 AND student_id < $2', [session.id, studentId]),
  ]);
  const known = new Map(progress.map(p => [p.card_id, p.known]));
  const on = (card, which) => examples.filter(e => e.card_id === card.id && e[which]).map(({ words, drawing }) => ({ words, drawing }));
  // A card with few examples so far, and not the same one for everybody
  const count = card => examples.filter(e => e.card_id === card.id).length;
  const from = cards.length ? nth % cards.length : 0;
  const open = [...cards.slice(from), ...cards.slice(0, from)].filter(c => !on(c, 'mine').length);
  return {
    step: session.cards_step,
    ...lesson,
    cards: cards.map(c => ({ ...c, known: known.get(c.id) ?? null, examples: on(c, 'shown'), mine: on(c, 'mine')[0] || null })),
    write_first: open.reduce((best, c) => (!best || count(c) < count(best) ? c : best), null)?.id || null,
  };
}

const changed = session => events.emit('classpulse:cards_changed', { sessionId: session.id });

async function mark(session, cardId, person, known) {
  const { rowCount } = await query(
    `INSERT INTO classpulse_card_progress (session_id, card_id, person, known, missed)
     SELECT $1, c.id, $3, $4, CASE WHEN $4 THEN 0 ELSE 1 END FROM classpulse_cards c WHERE c.id::text = $2 AND c.lesson_id = $5
     ON CONFLICT (session_id, card_id, person) DO UPDATE SET known = EXCLUDED.known, updated_at = now(),
       missed = classpulse_card_progress.missed + EXCLUDED.missed`,
    [session.id, String(cardId), person, known, session.lesson_id]);
  if (rowCount) changed(session);
  return rowCount > 0;
}

// A new example takes the old one's place, and isn't on the card until the teacher looked at it.
async function writeExample(session, cardId, person, body) {
  const kind = body.drawing ? 'draw' : 'short_answer';
  const answer = readAnswer({ question_type: kind, settings: { max_chars: 200 } }, { drawing: body.drawing, text_value: body.words });
  if (answer.error) return answer;
  const { rowCount } = await query(
    `INSERT INTO classpulse_card_examples (session_id, card_id, person, words, drawing)
     SELECT $1, c.id, $3, $4, $5::jsonb FROM classpulse_cards c WHERE c.id::text = $2 AND c.lesson_id = $6
     ON CONFLICT (session_id, card_id, person) DO UPDATE SET words = EXCLUDED.words, drawing = EXCLUDED.drawing, shown = false`,
    [session.id, String(cardId), person, answer.text_value, answer.drawing_data, session.lesson_id]);
  if (!rowCount) return { error: 'Card not found' };
  changed(session);
  return {};
}

// What the teacher's page, the class screen and the results show.
async function forTeacher(session) {
  const [cards, { rows: progress }, { rows: examples }] = await Promise.all([
    cardsOf(session.lesson_id),
    query('SELECT card_id, person, known, missed FROM classpulse_card_progress WHERE session_id = $1', [session.id]),
    query(
      `SELECT e.id, e.card_id, e.words, e.drawing, e.shown, COALESCE(u.full_name, ss.practice_name) AS name
       FROM classpulse_card_examples e LEFT JOIN users u ON u.id = e.person
       LEFT JOIN classpulse_session_students ss ON ss.session_id = e.session_id AND ss.practice_id = e.person
       WHERE e.session_id = $1 ORDER BY e.created_at`, [session.id]),
  ]);
  const people = {};
  for (const p of progress) if (p.known) people[p.person] = (people[p.person] || 0) + 1;
  return {
    step: session.cards_step,
    known_by: people, // student: how many cards they know
    list: cards.map(c => {
      const marks = progress.filter(p => p.card_id === c.id);
      return {
        ...c,
        known: marks.filter(p => p.known).length,
        missed: marks.filter(p => p.missed).length,
        examples: examples.filter(e => e.card_id === c.id).map(({ card_id: _c, ...e }) => e),
      };
    }),
  };
}

// A lesson with one multiple choice question for each card. The wrong choices are
// the meanings of other cards, so it takes at least two different ones.
async function makeQuiz(lesson, userId) {
  const cards = (await cardsOf(lesson.id)).filter(c => c.term && c.meaning);
  const meanings = [...new Map(cards.map(c => [c.meaning.toLowerCase(), c.meaning])).values()];
  if (meanings.length < 2) return null;
  const shuffle = list => list.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  return withTransaction(async client => {
    const { rows: [quiz] } = await client.query(
      `INSERT INTO classpulse_lessons (teacher_id, title, subject, grade_level, folder, tags) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [userId, `${lesson.title} (Quiz)`, lesson.subject, lesson.grade_level, lesson.teacher_id === userId ? lesson.folder : null, lesson.tags || []]);
    for (const [i, card] of cards.entries()) {
      // Another card with the same term may be just as right
      const alsoRight = cards.filter(c => c.term.toLowerCase() === card.term.toLowerCase()).map(c => c.meaning.toLowerCase());
      const wrong = shuffle(meanings.filter(m => !alsoRight.includes(m.toLowerCase()))).slice(0, 3);
      if (!wrong.length) continue;
      const { rows: [page] } = await client.query(
        `INSERT INTO classpulse_pages (lesson_id, position, title) VALUES ($1, $2, $3) RETURNING id`, [quiz.id, i + 1, card.term]);
      const { rows: [question] } = await client.query(
        `INSERT INTO classpulse_questions (page_id, question_type, prompt, settings, position, points) VALUES ($1, 'multiple_choice', $2, '{}', 1, 1) RETURNING id`,
        [page.id, `What does “${card.term}” mean?`]);
      await client.query(
        `INSERT INTO classpulse_question_options (question_id, text, is_correct, position)
         SELECT $1, t, t = $3, n FROM unnest($2::text[]) WITH ORDINALITY AS x(t, n)`, [question.id, shuffle([card.meaning, ...wrong]), card.meaning]);
    }
    return quiz.id;
  });
}

// --- The made-up students of a practice run -------------------------------------------
const EXAMPLES = ['I saw this on the way to school.', 'We did this in the last lesson.', 'My family talks about it at dinner.', 'There is one in our classroom.'];

// The next one marks a card or writes an example. Returns how many are left to do.
async function practiceStep(session) {
  const writing = session.cards_step === 'examples';
  const done = writing ? 'classpulse_card_examples' : 'classpulse_card_progress';
  // One example each, and every card once
  const { rows: [next] } = await query(
    `SELECT s.practice_id, s.nth, c.id AS card_id, COUNT(*) OVER ()::int AS waiting
     FROM (SELECT practice_id, ROW_NUMBER() OVER (ORDER BY practice_name)::int - 1 AS nth
           FROM classpulse_session_students WHERE session_id = $1 AND practice_id IS NOT NULL) s
     CROSS JOIN (SELECT id, ROW_NUMBER() OVER (ORDER BY position)::int - 1 AS nth, COUNT(*) OVER ()::int AS total FROM classpulse_cards WHERE lesson_id = $2) c
     WHERE (NOT $3 OR c.nth = s.nth % c.total)
       AND NOT EXISTS (SELECT 1 FROM ${done} d WHERE d.session_id = $1 AND d.card_id = c.id AND d.person = s.practice_id)
     ORDER BY random() LIMIT 1`, [session.id, session.lesson_id, writing]);
  await query('UPDATE classpulse_session_students SET last_seen_at = now() WHERE session_id = $1 AND practice_id IS NOT NULL', [session.id]);
  if (!next) return 0;
  if (writing) await writeExample(session, next.card_id, next.practice_id, { words: EXAMPLES[next.nth % EXAMPLES.length] });
  else await mark(session, next.card_id, next.practice_id, Math.random() < 0.75);
  return next.waiting - 1;
}

module.exports = { MAX_CARDS, language, cardsOf, saveCards, lastTime, forStudent, mark, writeExample, forTeacher, makeQuiz, practiceStep };
