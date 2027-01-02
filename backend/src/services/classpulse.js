const { randomInt } = require('crypto');
const { query } = require('../db');
const { forTeacher } = require('./classpulseCards');
const { skipped, openQuestion } = require('./classpulseVideo');
const { isRight, rightAnswer, parseDrawing, scoreOf } = require('./classpulseAnswers');

// ---------------------------------------------------------------------------
// Join Code
// ---------------------------------------------------------------------------

// 6-character uppercase alphanumeric, excluding visually confusable chars
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateJoinCode() {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += CODE_CHARS[randomInt(CODE_CHARS.length)];
  }
  return code;
}

async function generateUniqueJoinCode() {
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = generateJoinCode();
    const { rows } = await query(
      `SELECT 1 FROM classpulse_sessions WHERE join_code = $1`,
      [code]
    );
    if (!rows.length) return code;
  }
  throw new Error('Failed to generate a unique join code after 20 attempts');
}

// ---------------------------------------------------------------------------
// Class Pulse Score
// ---------------------------------------------------------------------------
// 40% participation + 40% comprehension + 20% focus
// Called on every response event and off-task event to keep the gauge live.

async function calcPulseScore(sessionId, focusData = null) {
  const [{ rows: students }, { rows: responses }, { rows: session }] = await Promise.all([
    query(
      `SELECT COALESCE(student_id, practice_id) AS student_id FROM classpulse_session_students
       WHERE session_id = $1 AND status = 'active'`,
      [sessionId]
    ),
    query(
      `SELECT COALESCE(r.student_id, r.practice_id) AS student_id, r.question_id, r.option_ids, r.text_value, r.numeric_value,
              q.question_type, q.settings
       FROM classpulse_responses r
       JOIN classpulse_questions q ON q.id = r.question_id
       WHERE r.session_id = $1`,
      [sessionId]
    ),
    query(
      `SELECT id, mode, current_page_id FROM classpulse_sessions WHERE id = $1`,
      [sessionId]
    ),
  ]);

  const totalStudents = students.length;
  if (totalStudents === 0) return { score: 0, participation: 0, comprehension: 0, focus: 100 };

  const currentPageId = session[0]?.current_page_id;

  // Participation: % of students who submitted at least one response to any
  // question on the current page (or overall if no current page).
  let participatingStudents;
  if (currentPageId) {
    const { rows: pageQuestions } = await query(
      `SELECT id FROM classpulse_questions WHERE page_id = $1`,
      [currentPageId]
    );
    const open = await openQuestion(session[0], currentPageId); // in a video
    const pageQIds = new Set(open ? [open] : pageQuestions.map(q => q.id));
    participatingStudents = new Set(
      responses.filter(r => pageQIds.has(r.question_id)).map(r => r.student_id)
    ).size;
  } else {
    participatingStudents = new Set(responses.map(r => r.student_id)).size;
  }
  const participation = totalStudents > 0
    ? Math.round((participatingStudents / totalStudents) * 100)
    : 0;

  // Comprehension: aggregate across responses where a meaningful score exists.
  // - questions with a right answer: % of answers that are right
  // - everything else: proxy = participation
  // - mood / rating: normalized against scale max
  let comprehensionTotal = 0;
  let comprehensionSamples = 0;

  const byQuestion = {};
  for (const r of responses) {
    if (!byQuestion[r.question_id]) byQuestion[r.question_id] = { type: r.question_type, settings: r.settings, rows: [] };
    byQuestion[r.question_id].rows.push(r);
  }

  for (const [qId, { type, settings, rows: qResponses }] of Object.entries(byQuestion)) {
    if (['multiple_choice', 'true_false', 'number', 'short_answer'].includes(type)) {
      const { rows: right } = await query(
        `SELECT id FROM classpulse_question_options WHERE question_id = $1 AND is_correct = true`,
        [qId]
      );
      const question = { question_type: type, settings, right_ids: right.map(o => o.id) };
      const marks = qResponses.map(r => isRight(question, r)).filter(m => m !== null);
      if (!marks.length) continue;
      comprehensionTotal += Math.round((marks.filter(Boolean).length / marks.length) * 100);
      comprehensionSamples++;
    } else if (type === 'rating') {
      const max = settings?.scale_max ?? 5;
      const min = settings?.scale_min ?? 1;
      const range = max - min;
      if (range > 0) {
        const avgRaw = qResponses.reduce((s, r) => s + (Number(r.numeric_value) || min), 0) / qResponses.length;
        comprehensionTotal += Math.round(((avgRaw - min) / range) * 100);
        comprehensionSamples++;
      }
    }
  }

  const comprehension = comprehensionSamples > 0
    ? Math.round(comprehensionTotal / comprehensionSamples)
    : participation; // fall back to participation when no gradeable questions

  // Focus: % of students NOT showing off-task indicators in last 60s.
  // focusData is an optional map of { studentId -> offTaskAt (timestamp) }.
  // Passed in from the socket layer which tracks off-task activity events.
  let focus = 100;
  if (focusData && totalStudents > 0) {
    const cutoff = Date.now() - 60_000;
    const offTask = students.filter(s =>
      focusData[s.student_id] && focusData[s.student_id] > cutoff
    ).length;
    focus = Math.round(((totalStudents - offTask) / totalStudents) * 100);
  }

  const score = Math.round(0.4 * participation + 0.4 * comprehension + 0.2 * focus);

  return { score, participation, comprehension, focus };
}

// ---------------------------------------------------------------------------
// Response Aggregation (for dashboard REST poll + session report)
// ---------------------------------------------------------------------------

async function aggregateResponses(sessionId, questionId) {
  const [{ rows: question }, { rows: all }, { rows: options }] = await Promise.all([
    query(
      `SELECT q.*, p.lesson_id FROM classpulse_questions q
       JOIN classpulse_pages p ON p.id = q.page_id
       WHERE q.id = $1`,
      [questionId]
    ),
    query(
      `SELECT r.*, COALESCE(u.full_name, ss.practice_name) AS full_name, COALESCE(r.student_id, r.practice_id) AS student_id
       FROM classpulse_responses r
       LEFT JOIN users u ON u.id = r.student_id
       LEFT JOIN classpulse_session_students ss ON ss.session_id = r.session_id AND ss.practice_id = r.practice_id
       WHERE r.session_id = $1 AND r.question_id = $2
       ORDER BY r.submitted_at`,
      [sessionId, questionId]
    ),
    query(
      `SELECT * FROM classpulse_question_options WHERE question_id = $1 ORDER BY position`,
      [questionId]
    ),
  ]);

  if (!question.length) return null;
  const q = question[0];
  const responses = all.filter(r => !r.is_hidden);

  let aggregate = null;
  if (['multiple_choice', 'true_false', 'poll'].includes(q.question_type)) {
    const tally = {};
    for (const o of options) tally[o.id] = { text: o.text, is_correct: o.is_correct, count: 0 };
    for (const r of responses) {
      for (const id of (r.option_ids || [])) {
        if (tally[id]) tally[id].count++;
      }
    }
    aggregate = { type: 'tally', options: Object.entries(tally).map(([id, v]) => ({ id, ...v })) };
  } else if (q.question_type === 'short_answer' || q.question_type === 'exit_ticket') {
    aggregate = { type: 'list' };
  } else if (['draw', 'drag', 'number'].includes(q.question_type)) {
    aggregate = { type: q.question_type };
  }

  const marked = { ...q, right_ids: options.filter(o => o.is_correct).map(o => o.id) };
  const shape = (r, i) => ({
    id:             r.id,
    student_id:     r.student_id,
    anonymousOrder: i + 1,
    text_value:     r.text_value,
    numeric_value:  r.numeric_value === null ? null : Number(r.numeric_value),
    option_ids:     r.option_ids,
    drawing:        parseDrawing(r.drawing_data),
    is_right:       isRight(marked, r),
    tries:          r.tries,
    submitted_at:   r.submitted_at,
    is_flagged:     r.is_flagged,
    // name is included here for the teacher-only REST response;
    // the socket fan-out strips the name before broadcasting
    student_name:   r.full_name,
  });

  return {
    question:  { id: q.id, type: q.question_type, prompt: q.prompt, settings: q.settings, options, right: rightAnswer(q, options), at_seconds: q.at_seconds === null ? null : Number(q.at_seconds) },
    responses: responses.map(shape),
    // Only for the teacher's page, to show them again
    hidden:    all.filter(r => r.is_hidden).map(shape),
    aggregate,
    total_responses: responses.length,
  };
}

// ---------------------------------------------------------------------------
// Session Report
// ---------------------------------------------------------------------------

async function buildSessionReport(sessionId) {
  const [{ rows: [session] }, { rows: students }, { rows: allResponses }] = await Promise.all([
    query(
      `SELECT s.*, u.full_name AS teacher_name,
              l.title AS lesson_title, l.kind, c.name AS class_name
       FROM classpulse_sessions s
       JOIN users u ON u.id = s.teacher_id
       LEFT JOIN classpulse_lessons l ON l.id = s.lesson_id
       LEFT JOIN classes c ON c.id = s.class_id
       WHERE s.id = $1`,
      [sessionId]
    ),
    query(
      `SELECT ss.student_id, ss.joined_at, ss.last_seen_at, ss.status,
              u.full_name, u.email
       FROM classpulse_session_students ss
       JOIN users u ON u.id = ss.student_id
       WHERE ss.session_id = $1
       ORDER BY u.full_name`,
      [sessionId]
    ),
    query(
      `SELECT r.*, q.prompt, q.question_type, q.settings, q.points, q.off_per_try, q.lowest_score, q.at_seconds::float AS at_seconds, p.title AS page_title, p.position,
              p.id AS page_id, p.image_url
       FROM classpulse_responses r
       JOIN classpulse_questions q ON q.id = r.question_id
       JOIN classpulse_pages p ON p.id = q.page_id
       WHERE r.session_id = $1
       ORDER BY p.position, q.at_seconds NULLS LAST, q.position, r.submitted_at`,
      [sessionId]
    ),
  ]);

  if (!session) return null;

  // Option text/correctness for every answered question — without this a
  // report consumer only has bare option UUIDs and can't render MC answers.
  // Who went past a question in a video without an answer
  const missed = await skipped(sessionId);
  const { rows: unanswered } = missed.length ? await query(
    `SELECT q.id AS question_id, q.prompt, q.question_type, q.settings, q.points, q.at_seconds::float AS at_seconds, q.position AS place, p.title AS page_title, p.position, p.id AS page_id, p.image_url
     FROM classpulse_questions q JOIN classpulse_pages p ON p.id = q.page_id WHERE q.id = ANY($1)`, [[...new Set(missed.map(m => m.question_id))]]) : { rows: [] };

  const answeredQuestionIds = [...new Set([...allResponses, ...unanswered].map(r => r.question_id))];
  const { rows: allOptions } = answeredQuestionIds.length
    ? await query(
        `SELECT id, question_id, text, is_correct, position
         FROM classpulse_question_options
         WHERE question_id = ANY($1)
         ORDER BY position`,
        [answeredQuestionIds]
      )
    : { rows: [] };
  const optionsByQuestion = {};
  for (const o of allOptions) {
    (optionsByQuestion[o.question_id] ||= []).push(o);
  }

  const durationMs = session.ended_at
    ? new Date(session.ended_at) - new Date(session.started_at)
    : Date.now() - new Date(session.started_at);
  const durationMin = Math.round(durationMs / 60_000);

  const flashcards = session.kind === 'cards' ? await forTeacher(session) : null;
  const { rows: marked } = flashcards
    ? await query('SELECT person, COUNT(*)::int AS cards FROM classpulse_card_progress WHERE session_id = $1 GROUP BY person', [sessionId]) : { rows: [] };
  const respondingStudents = new Set([...allResponses.map(r => r.student_id), ...marked.map(m => m.person)]).size;
  const participationPct = students.length > 0
    ? Math.round((respondingStudents / students.length) * 100)
    : 0;

  // Group responses by question
  const byQuestion = {};
  for (const r of [...allResponses, ...unanswered]) {
    if (!byQuestion[r.question_id]) {
      byQuestion[r.question_id] = {
        question_id:   r.question_id,
        prompt:        r.prompt,
        question_type: r.question_type,
        page_title:    r.page_title,
        page_position: r.position,
        page_id:       r.page_id,
        image_url:     r.image_url,
        settings:      r.settings,
        points:        r.points === null ? null : Number(r.points),
        at_seconds:    r.at_seconds,
        skipped:       missed.filter(m => m.question_id === r.question_id).map(m => m.student_id),
        options:       optionsByQuestion[r.question_id] || [],
        responses:     [],
      };
    }
    if (!r.id) continue;
    const marked = { ...r, right_ids: byQuestion[r.question_id].options.filter(o => o.is_correct).map(o => o.id) };
    byQuestion[r.question_id].responses.push({
      student_id:    r.student_id,
      text_value:    r.text_value,
      numeric_value: r.numeric_value === null ? null : Number(r.numeric_value),
      option_ids:    r.option_ids,
      drawing:       parseDrawing(r.drawing_data),
      is_right:      isRight(marked, r),
      tries:         r.tries,
      score:         scoreOf(marked, r),
      submitted_at:  r.submitted_at,
      is_flagged:    r.is_flagged,
    });
  }

  return {
    ...(flashcards && { cards: flashcards }),
    session: {
      id:               session.id,
      join_code:        session.join_code,
      mode:             session.mode,
      status:           session.status,
      teacher_name:     session.teacher_name,
      lesson_title:     session.lesson_title,
      class_name:       session.class_name,
      started_at:       session.started_at,
      ended_at:         session.ended_at,
      duration_minutes: durationMin,
      teacher_comments: session.teacher_comments,
    },
    participation: {
      total_joined:       students.length,
      responded:          respondingStudents,
      participation_pct:  participationPct,
    },
    students,
    questions: Object.values(byQuestion).sort((a, b) => a.page_position - b.page_position || (a.at_seconds ?? Infinity) - (b.at_seconds ?? Infinity) || 0),
    total_responses: allResponses.length + marked.reduce((n, m) => n + m.cards, 0),
    flagged_count:   allResponses.filter(r => r.is_flagged).length,
  };
}

module.exports = {
  generateUniqueJoinCode,
  calcPulseScore,
  aggregateResponses,
  buildSessionReport,
};
