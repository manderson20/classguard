// The ClassPulse gradebook: scores of lessons, a class at a time or one lesson at a
// time, and how sections of the same lesson compare. Only lessons of classes that the
// person teaches, unless they may see every class.
const { query } = require('../db');
const { google } = require('googleapis');
const { taughtOf, questionsOf } = require('./classpulseTaught');
const { scoreOf, isRight, parseDrawing, NOT_GRADED } = require('./classpulseAnswers');
const { noFormula } = require('./spreadsheet');
const { getTimeZone } = require('./schoolTime');

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d\d-\d\d$/;
const MAX_LESSONS = 200;
const round = n => Math.round(n * 100) / 100;
const mean = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const percent = share => (share === null ? null : Math.round(share * 100));

// who: { userId, every }. A lesson without a class belongs to who started it.
const SEEN = `($2 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $1) OR (s.class_id IS NULL AND s.teacher_id = $1))`;
// As pages write it: Biology, Period 2
const CLASS = `concat_ws(', ', c.name, CASE WHEN c.period ~ '^(\\d{1,2}|[A-Za-z])$' THEN 'Period ' || c.period ELSE nullif(c.period, '') END)`;
const FIELDS = `s.id, s.lesson_id, s.class_id, s.status, s.started_at, s.ended_at, s.taught, l.title, ${CLASS} AS class_name`;
const FROM = `FROM classpulse_sessions s LEFT JOIN classpulse_lessons l ON l.id = s.lesson_id LEFT JOIN classes c ON c.id = s.class_id
  WHERE NOT s.is_practice AND COALESCE(s.taught->>'kind', l.kind) IS DISTINCT FROM 'cards' AND ${SEEN}`;

// Lessons in a stretch of time. Days are the school's own.
async function sessionsOf(who, { class_id: classId, lesson_id: lessonId, class_ids: classIds, from, to, lessons }) {
  const list = value => (value ? String(value).split(',').filter(v => UUID.test(v)) : null);
  const { rows } = await query(
    `SELECT ${FIELDS} ${FROM}
       AND ($3::uuid IS NULL OR s.class_id = $3) AND ($4::uuid IS NULL OR s.lesson_id = $4)
       AND ($5::date IS NULL OR s.started_at >= $5::date::timestamp AT TIME ZONE $7) AND ($6::date IS NULL OR s.started_at < ($6::date + 1)::timestamp AT TIME ZONE $7)
       AND ($8::uuid[] IS NULL OR s.class_id = ANY($8)) AND ($9::uuid[] IS NULL OR s.lesson_id = ANY($9))
     ORDER BY s.started_at DESC LIMIT ${MAX_LESSONS}`,
    [who.userId, who.every, UUID.test(classId) ? classId : null, UUID.test(lessonId) ? lessonId : null,
      DAY.test(from) ? from : null, DAY.test(to) ? to : null, await getTimeZone(), list(classIds), list(lessons)]);
  return rows.reverse();
}

const session = async (who, id) => (UUID.test(id) ? (await query(`SELECT ${FIELDS} ${FROM} AND s.id = $3`, [who.userId, who.every, id])).rows[0] || null : null);

// One student's result for one question. Null: it doesn't count (yet).
// state: right, part, wrong, grade (a person has to look), none (not answered), left_out.
function cellOf(question, answer, given, { ended, counts }) {
  const stateOf = score => (score >= question.points ? 'right' : score > 0 ? 'part' : 'wrong');
  if (given?.left_out) return { state: 'left_out', score: null };
  if (given) return { state: stateOf(Number(given.score)), score: Number(given.score), by_hand: true };
  if (!answer) return ended && counts ? { state: 'none', score: 0 } : null;
  const score = scoreOf(question, answer);
  if (score === null) return { state: 'grade', score: null };
  return { state: isRight(question, answer) ? 'right' : stateOf(score), score };
}

// Sessions with their graded questions, and every student's cells and sum.
async function load(sessions, { answers: withAnswers } = {}) {
  const ids = sessions.map(s => s.id);
  const columns = `session_id, question_id, student_id, text_value, numeric_value::float AS numeric_value, option_ids, tries, submitted_at${withAnswers ? ', drawing_data, work' : ''}`;
  const [{ rows: answers }, { rows: given }, { rows: joined }, { rows: members }] = await Promise.all([
    query(`SELECT ${columns} FROM classpulse_responses WHERE session_id = ANY($1) AND student_id IS NOT NULL`, [ids]),
    query('SELECT * FROM classpulse_scores WHERE session_id = ANY($1)', [ids]),
    query(`SELECT j.session_id, u.id, COALESCE(u.full_name, u.email) AS name, u.email FROM classpulse_session_students j JOIN users u ON u.id = j.student_id WHERE j.session_id = ANY($1)`, [ids]),
    query(`SELECT m.class_id, u.id, COALESCE(u.full_name, u.email) AS name, u.email FROM class_members m JOIN users u ON u.id = m.student_id WHERE m.class_id = ANY($1)`, [[...new Set(sessions.map(s => s.class_id).filter(Boolean))]]),
  ]);
  const at = (row, question, student) => row.question_id === question && row.student_id === student;
  return Promise.all(sessions.map(async (s) => {
    const taught = await taughtOf(s);
    const mine = answers.filter(a => a.session_id === s.id), scores = given.filter(g => g.session_id === s.id);
    const ended = s.status === 'ended';
    const questions = questionsOf(taught).filter(q => q.points && !NOT_GRADED.includes(q.question_type));
    const people = new Map([...members.filter(m => m.class_id === s.class_id), ...joined.filter(j => j.session_id === s.id)].map(({ id, name, email }) => [id, { id, name, email }]));
    const there = new Set(joined.filter(j => j.session_id === s.id).map(j => j.id));
    // What nobody answered was never asked
    const asked = new Set([...mine, ...scores].map(a => a.question_id));
    const students = [...people.values()].map((student) => {
      const cells = questions.map((q) => {
        const answer = mine.find(a => at(a, q.id, student.id));
        const hand = scores.find(g => at(g, q.id, student.id));
        const counts = there.has(student.id) && (asked.has(q.id) || taught.skipped.some(m => m.question_id === q.id && m.student_id === student.id));
        const cell = cellOf(q, answer, hand, { ended, counts });
        return cell && { ...cell, ...(hand?.note && { note: hand.note }), ...(hand?.rubric && { rubric: hand.rubric }), ...(withAnswers && answer && { answer: shape(answer) }) };
      });
      return { ...student, absent: !there.has(student.id) && !cells.some(Boolean), cells, ...sumOf(questions, cells) };
    }).sort((a, b) => a.name.localeCompare(b.name));
    return {
      id: s.id, lesson_id: s.lesson_id, class_id: s.class_id, class_name: s.class_name || null, title: taught.title || s.title || 'Untitled Lesson',
      status: s.status, started_at: s.started_at, questions, students, taught,
      points: round(questions.filter(q => !q.settings?.extra && (asked.has(q.id) || !ended)).reduce((n, q) => n + q.points, 0)),
      average: percent(mean(students.filter(x => x.of).map(x => x.earned / x.of))),
      to_grade: students.reduce((n, x) => n + x.to_grade, 0),
    };
  }));
}

const shape = a => ({ text_value: a.text_value, numeric_value: a.numeric_value, option_ids: a.option_ids, drawing: parseDrawing(a.drawing_data), work: a.work, tries: a.tries, submitted_at: a.submitted_at });

// What counts so far. Extra credit adds points, but not to what could be reached.
function sumOf(questions, cells) {
  const sum = { earned: 0, of: 0, to_grade: 0 };
  cells.forEach((cell, i) => {
    if (cell?.state === 'grade') sum.to_grade += 1;
    else if (cell && cell.state !== 'left_out') { sum.earned += cell.score; if (!questions[i].settings?.extra) sum.of += questions[i].points; }
  });
  return { earned: round(sum.earned), of: round(sum.of), to_grade: sum.to_grade };
}

// --- One class ---------------------------------------------------------------------
async function classBook(who, filter) {
  const lessons = (await load(await sessionsOf(who, filter))).filter(l => l.points || l.questions.length);
  const names = new Map(lessons.flatMap(l => l.students.map(({ id, name, email }) => [id, { id, name, email }])));
  const students = [...names.values()].sort((a, b) => a.name.localeCompare(b.name)).map((student) => {
    const scores = lessons.map((l) => {
      const mine = l.students.find(x => x.id === student.id);
      return !mine || mine.absent ? null : { earned: mine.earned, of: mine.of, to_grade: mine.to_grade };
    });
    const all = key => round(scores.reduce((n, x) => n + (x?.[key] || 0), 0));
    return { ...student, scores, earned: all('earned'), of: all('of'), to_grade: all('to_grade'), percent: all('of') ? percent(all('earned') / all('of')) : null };
  });
  return {
    lessons: lessons.map(({ id, lesson_id, title, started_at, status, points, average, to_grade }) => ({ id, lesson_id, title, started_at, status, points, average, to_grade })),
    students, average: percent(mean(students.filter(s => s.of).map(s => s.earned / s.of))), to_grade: students.reduce((n, s) => n + s.to_grade, 0),
  };
}

// Classes that had a lesson, and lessons, to choose from
async function choices(who) {
  const { rows } = await query(
    `SELECT s.class_id, ${CLASS} AS class_name, s.lesson_id, COALESCE(l.title, s.taught->>'title') AS title, max(s.started_at) AS last ${FROM}
       AND s.class_id IS NOT NULL GROUP BY 1, 2, 3, 4 ORDER BY last DESC LIMIT 2000`, [who.userId, who.every]);
  const unique = (key, make) => [...new Map(rows.filter(r => r[key]).map(r => [r[key], make(r)])).values()];
  return {
    classes: unique('class_id', r => ({ id: r.class_id, name: r.class_name })).sort((a, b) => a.name.localeCompare(b.name)),
    lessons: unique('lesson_id', r => ({ id: r.lesson_id, title: r.title })).map(l => ({ ...l, class_ids: [...new Set(rows.filter(r => r.lesson_id === l.id).map(r => r.class_id))] })),
  };
}

// --- One lesson ----------------------------------------------------------------------
async function oneLesson(who, id) {
  const found = await session(who, id);
  if (!found) return null;
  const [{ taught: _taught, ...lesson }] = await load([found], { answers: true });
  return {
    ...lesson,
    questions: lesson.questions.map((q, i) => {
      const counted = lesson.students.map(s => s.cells[i]).filter(c => c && c.score !== null);
      return {
        id: q.id, prompt: q.prompt, question_type: q.question_type, points: q.points, settings: q.settings, options: q.options,
        page: { id: q.page.id, title: q.page.title, position: q.page.position, image_url: q.page.image_url },
        average: percent(mean(counted.map(c => c.score / q.points))), to_grade: lesson.students.filter(s => s.cells[i]?.state === 'grade').length,
      };
    }),
  };
}

// body: { question_id, student_id } and { score, rubric, note }, { left_out: true } or
// { reset: true }, which brings back ClassGuard's own score. Gives an error text or null.
async function setScore(who, id, body) {
  const found = await session(who, id);
  if (!found) return { status: 404, error: 'Lesson not found' };
  const question = questionsOf(await taughtOf(found)).find(q => q.id === body.question_id);
  if (!question?.points || NOT_GRADED.includes(question.question_type)) return { status: 404, error: 'Question not found' };
  const { rows } = UUID.test(body.student_id) ? await query(
    `SELECT 1 FROM classpulse_session_students WHERE session_id = $1 AND student_id = $2
     UNION SELECT 1 FROM class_members WHERE class_id = $3 AND student_id = $2`, [id, body.student_id, found.class_id]) : { rows: [] };
  if (!rows.length) return { status: 404, error: 'Student not found' };
  const key = [id, question.id, body.student_id];
  if (body.reset === true) { await query('DELETE FROM classpulse_scores WHERE session_id = $1 AND question_id = $2 AND student_id = $3', key); return null; }

  const leftOut = body.left_out === true;
  const lines = question.settings?.rubric;
  const rubric = !leftOut && lines && Array.isArray(body.rubric)
    ? lines.map((l, i) => Math.min(l.points, Math.max(0, round(Number(body.rubric[i]) || 0)))) : null;
  const typed = body.score === '' || body.score === null || body.score === undefined ? NaN : Number(body.score);
  const score = leftOut ? null : Number.isFinite(typed) ? typed : rubric ? rubric.reduce((a, b) => a + b, 0) : NaN;
  if (!leftOut && !(score >= 0 && score <= question.points)) return { status: 400, error: `Type a score from 0 to ${question.points}` };
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) || null : null;
  await query(
    `INSERT INTO classpulse_scores (session_id, question_id, student_id, score, left_out, rubric, note, graded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (session_id, question_id, student_id) DO UPDATE SET score = EXCLUDED.score, left_out = EXCLUDED.left_out, rubric = EXCLUDED.rubric,
       note = EXCLUDED.note, graded_by = EXCLUDED.graded_by, graded_at = now()`,
    [...key, score === null ? null : round(score), leftOut, rubric && JSON.stringify(rubric), note, who.userId]);
  return null;
}

// --- Sections of one lesson ------------------------------------------------------------
// Which classes had this lesson, and when
async function sections(who, lessonId) {
  if (!UUID.test(lessonId)) return [];
  const { rows: classes } = await query(
    `SELECT c.id, ${CLASS} AS name FROM classes c JOIN class_staff t ON t.class_id = c.id AND t.user_id = $1
     WHERE EXISTS (SELECT 1 FROM classpulse_lessons WHERE id = $2) ORDER BY c.name`, [who.userId, lessonId]);
  const lessons = await load(await sessionsOf(who, { lesson_id: lessonId }));
  const named = new Map([...classes.map(c => [c.id, c.name]), ...lessons.filter(l => l.class_id).map(l => [l.class_id, l.class_name])]);
  return [...named].map(([id, name]) => {
    const last = lessons.findLast(l => l.class_id === id);
    return { class_id: id, name, session: last ? { id: last.id, started_at: last.started_at, status: last.status, average: last.average, to_grade: last.to_grade } : null };
  }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

const plain = text => String(text ?? '').replace(/\s+/g, ' ').trim();

// An exit ticket, as students see it (QuestionRenderers.jsx)
const LEVELS = ['Not Yet', 'Getting There', 'I Think So', 'Got It!'];

// How a group of answers to one question went: { percent, answered, options, common }
function picture(question, entries) {
  const answers = entries.map(e => e.answer).filter(Boolean);
  const marks = question.points ? entries.map(e => e.cell).filter(c => c && c.score !== null && c.state !== 'none') : [];
  const rights = answers.map(a => isRight(question, a)).filter(r => r !== null);
  const share = rights.length ? mean(rights.map(Number)) : marks.length ? mean(marks.map(c => c.score / question.points)) : null;
  const exit = question.question_type === 'exit_ticket';
  const choices = exit ? LEVELS.map((text, i) => ({ id: i + 1, text })) : question.options;
  if (choices.length) {
    return { percent: percent(share), answered: answers.length, options: choices.map((o) => {
      const n = answers.filter(a => (exit ? Number(a.numeric_value) === o.id : (a.option_ids || []).includes(o.id))).length;
      return { text: o.text, is_correct: o.is_correct, count: n, percent: answers.length ? Math.round(n / answers.length * 100) : null };
    }) };
  }
  const said = new Map();
  for (const a of ['draw', 'drag'].includes(question.question_type) ? [] : answers) {
    const text = plain(a.numeric_value ?? a.text_value);
    const seen = said.get(text.toLowerCase()) || { text: text.slice(0, 120), count: 0 };
    said.set(text.toLowerCase(), { ...seen, count: seen.count + 1 });
  }
  const common = [...said.values()].sort((a, b) => b.count - a.count).filter(x => x.count > 1).slice(0, 5)
    .map(x => ({ ...x, percent: Math.round(x.count / answers.length * 100) }));
  return { percent: percent(share), answered: answers.length, options: [], common };
}

// Every question of a lesson, with all sections together and each one. The questions
// that most students missed come first.
async function compare(who, filter) {
  if (!UUID.test(filter.lesson_id)) return { sections: [], questions: [] };
  const lessons = (await load((await sessionsOf(who, filter)).filter(s => s.class_id)));
  const classes = [...new Map(lessons.map(l => [l.class_id, l.class_name]))].map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  // Also answers to questions without points.
  // The lesson may have changed between two sections. A question keeps its id, and the
  // newest words are shown; choices are matched by their words.
  const questions = new Map();
  for (const l of lessons) for (const q of questionsOf(l.taught)) questions.set(q.id, q);
  const { rows: given } = await query(
    `SELECT session_id, question_id, student_id, text_value, numeric_value::float AS numeric_value, option_ids FROM classpulse_responses WHERE session_id = ANY($1) AND student_id IS NOT NULL`, [lessons.map(l => l.id)]);
  const entries = (question, own) => own.flatMap((l) => {
    const asked = questionsOf(l.taught).find(q => q.id === question.id);
    if (!asked) return [];
    const now = id => question.options.find(o => o.id === id || plain(o.text) === plain(asked.options.find(x => x.id === id)?.text))?.id;
    const i = l.questions.findIndex(q => q.id === question.id);
    return given.filter(a => a.session_id === l.id && a.question_id === question.id)
      .map(a => ({ answer: { ...a, option_ids: (a.option_ids || []).map(now).filter(Boolean) }, cell: i < 0 ? null : l.students.find(s => s.id === a.student_id)?.cells[i] }));
  });
  const list = [...questions.values()].map((q) => {
    const all = entries(q, lessons);
    return all.length && {
      id: q.id, prompt: q.prompt, question_type: q.question_type, all: picture(q, all),
      sections: classes.map(c => { const own = entries(q, lessons.filter(l => l.class_id === c.id)); return own.length ? picture(q, own) : null; }),
    };
  }).filter(Boolean);
  return {
    title: lessons.at(-1)?.title || null,
    sections: classes.map(c => ({ ...c, students: new Set(lessons.filter(l => l.class_id === c.id).flatMap(l => l.students.filter(s => !s.absent).map(s => s.id))).size })),
    questions: list.sort((a, b) => (a.all.percent ?? 101) - (b.all.percent ?? 101)),
  };
}

// --- Export -----------------------------------------------------------------------
const STATES = { grade: 'To grade', left_out: 'Left out' };
const day = (date, tz) => new Date(date).toLocaleDateString('en-US', { timeZone: tz, month: 'short', day: 'numeric', year: 'numeric' });
const pct = n => (n === null ? '' : `${n}%`);

// What a page shows, as { name, rows }. view: class, lesson or compare.
async function table(who, { view, ...filter }) {
  const tz = await getTimeZone();
  if (view === 'lesson') {
    const l = await oneLesson(who, filter.session_id);
    return l && {
      name: [l.title, l.class_name, day(l.started_at, tz)].filter(Boolean).join(' - '),
      rows: [
        ['Student', 'Email', 'Points', 'Of', 'Percent', 'To grade', ...l.questions.map((q, i) => `${i + 1}. ${plain(q.prompt)} (${q.points})`)],
        ...l.students.map(s => [s.name, s.email, ...(s.absent ? ['Absent', '', '', ''] : [s.earned, s.of, s.of ? pct(percent(s.earned / s.of)) : '', s.to_grade || '']),
          ...s.cells.map(c => (c ? STATES[c.state] ?? c.score : ''))]),
        ['Class average', '', '', '', pct(l.average), '', ...l.questions.map(q => pct(q.average))],
      ],
    };
  }
  if (view === 'compare') {
    const c = await compare(who, filter);
    const cells = (p, o) => (p ? pct(o === undefined ? p.percent : (p.options[o] || p.common?.[o])?.percent ?? null) : '');
    return c.title && {
      name: `${c.title} - Compare sections`,
      rows: [
        ['Question', 'Answer', 'All sections', ...c.sections.map(s => s.name)],
        ...c.questions.flatMap(q => [[plain(q.prompt), 'Right', cells(q.all), ...q.sections.map(s => cells(s))],
          ...q.all.options.map((o, i) => ['', `${o.text}${o.is_correct ? ' (right answer)' : ''}`, cells(q.all, i), ...q.sections.map(s => cells(s, i))]),
          ...(q.all.common || []).map(x => ['', x.text, pct(x.percent), ...q.sections.map(s => pct(s?.common?.find(y => y.text.toLowerCase() === x.text.toLowerCase())?.percent ?? null))])]),
      ],
    };
  }
  const { rows: [cls] } = UUID.test(filter.class_id) ? await query(`SELECT ${CLASS} AS name FROM classes c WHERE id = $1`, [filter.class_id]) : { rows: [] };
  if (!cls) return null;
  const b = await classBook(who, filter);
  return b.lessons.length ? {
    name: `${cls.name} - Gradebook`,
    rows: [
      ['Student', 'Email', 'Points', 'Of', 'Percent', 'To grade', ...b.lessons.map(l => `${l.title}, ${day(l.started_at, tz)} (${l.points})`)],
      ...b.students.map(s => [s.name, s.email, s.earned, s.of, pct(s.percent), s.to_grade || '', ...s.scores.map(x => x ? x.earned : '')]),
      ['Class average', '', '', '', pct(b.average), '', ...b.lessons.map(l => pct(l.average))],
    ],
  } : null;
}

const csv = ({ rows }) => '\uFEFF' + rows.map(row => row.map(v => `"${noFormula(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');

// A new sheet in the teacher's own Drive. The permission only reaches files that
// ClassGuard makes, and Google turns the table into a sheet by itself.
const SHEET_SCOPE = 'https://www.googleapis.com/auth/drive.file';
async function toGoogle(email, data) {
  const { getImpersonatedAuth } = require('./google');
  const drive = google.drive({ version: 'v3', auth: await getImpersonatedAuth([SHEET_SCOPE], email) });
  const { data: file } = await drive.files.create({
    requestBody: { name: data.name, mimeType: 'application/vnd.google-apps.spreadsheet' },
    media: { mimeType: 'text/csv', body: csv(data) }, fields: 'id, webViewLink',
  });
  return file.webViewLink;
}

module.exports = { classBook, choices, oneLesson, setScore, sections, compare, table, csv, toGoogle, load, session, SHEET_SCOPE, CLASS };
