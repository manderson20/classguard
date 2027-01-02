// What a teacher does while a ClassPulse lesson runs: a timer, showing the right
// answer, a quick check, picking a student, and letting students go at their own pace.
const { query } = require('../db');
const events = require('../events');
const pulseClass = require('./classpulseClass');

const FEELINGS = ['got_it', 'not_sure', 'lost'];
// What a page hands in by itself when the time is up still has to travel here
const LATE_SECONDS = 5;
const MAX_TIMER_SECONDS = 60 * 60;
const MAX_DAYS_OPEN = 366;

// Time left instead of a time of day, because the clocks of students' devices can be wrong.
async function runOf(sessionId, pageId) {
  const { rows: [run] } = await query(
    `SELECT closes_at <= now() AS closed, revealed, round(extract(epoch FROM closes_at - now()) * 1000)::int AS ms_left
     FROM classpulse_slide_runs WHERE session_id = $1 AND page_id = $2`, [sessionId, pageId]);
  return { closed: run?.closed === true, revealed: run?.revealed === true, ms_left: run?.ms_left > 0 ? run.ms_left : null };
}

async function takesAnswers(sessionId, questionId) {
  const { rows } = await query(
    `SELECT 1 FROM classpulse_questions q JOIN classpulse_sessions s ON s.id = $1
     LEFT JOIN classpulse_slide_runs r ON r.session_id = s.id AND r.page_id = q.page_id
     WHERE q.id = $2 AND (r.closes_at IS NULL OR r.closes_at > now() - make_interval(secs => $3::int))
       AND (s.due_at IS NULL OR s.due_at > now() - make_interval(secs => $3::int))`, [sessionId, questionId, LATE_SECONDS]);
  return rows.length > 0;
}

// action: 'timer' with seconds, 'more' with seconds, 'close', 'reveal' or 'open'
async function control(session, pageId, { action, seconds }) {
  const time = Math.min(MAX_TIMER_SECONDS, Math.max(5, Math.round(Number(seconds)) || 0));
  const next = {
    timer:  ['now() + make_interval(secs => $3::int)', 'false'],
    more:   ['GREATEST(r.closes_at, now()) + make_interval(secs => $3::int)', 'false'],
    close:  ['LEAST(r.closes_at, now())', 'r.revealed', 'now()'],
    reveal: ['LEAST(r.closes_at, now())', 'true', 'now()'],
    open:   ['NULL', 'false'],
  }[action];
  if (!next) return false;
  const first = next[2] || (action === 'open' ? 'NULL' : 'now() + make_interval(secs => $3::int)');
  const { rowCount } = await query(
    `INSERT INTO classpulse_slide_runs AS r (session_id, page_id, closes_at, revealed)
     SELECT $1, p.id, ${first}, $4 FROM classpulse_pages p WHERE p.id::text = $2 AND p.lesson_id = $5 AND $3::int IS NOT NULL
     ON CONFLICT (session_id, page_id) DO UPDATE SET closes_at = ${next[0]}, revealed = ${next[1]}`,
    [session.id, String(pageId), time, action === 'reveal', session.lesson_id]);
  if (rowCount) changed(session.id);
  return rowCount > 0;
}

const changed = sessionId => events.emit('classpulse:run_changed', { sessionId });

// --- Quick check -----------------------------------------------------------------
async function check(sessionId, person, feeling) {
  if (feeling === null) await query('DELETE FROM classpulse_checks WHERE session_id = $1 AND person = $2', [sessionId, person]);
  else if (!FEELINGS.includes(feeling)) return false;
  else await query(
    `INSERT INTO classpulse_checks (session_id, person, feeling) VALUES ($1, $2, $3)
     ON CONFLICT (session_id, person) DO UPDATE SET feeling = EXCLUDED.feeling, at = now()`, [sessionId, person, feeling]);
  events.emit('classpulse:check_changed', { sessionId });
  return true;
}

const checkOf = async (sessionId, person) => (await query(
  'SELECT feeling FROM classpulse_checks WHERE session_id = $1 AND person = $2', [sessionId, person])).rows[0]?.feeling || null;

// { got_it: [names], … } for the teacher
async function checks(sessionId) {
  const { rows } = await query(
    `SELECT c.feeling, COALESCE(s.practice_name, u.full_name, u.email) AS name
     FROM classpulse_checks c JOIN classpulse_session_students s ON s.session_id = c.session_id AND COALESCE(s.student_id, s.practice_id) = c.person
     LEFT JOIN users u ON u.id = s.student_id WHERE c.session_id = $1 ORDER BY 2`, [sessionId]);
  return Object.fromEntries(FEELINGS.map(f => [f, rows.filter(r => r.feeling === f).map(r => r.name)]));
}

async function clearChecks(sessionId) {
  await query('DELETE FROM classpulse_checks WHERE session_id = $1', [sessionId]);
  changed(sessionId);
}

// --- Pick a student ----------------------------------------------------------------
// Someone who is there now. Once everyone had a turn, it starts over.
async function pick(session) {
  const there = `session_id = $1 AND student_id IS DISTINCT FROM $2 AND (practice_id IS NOT NULL OR last_seen_at > now() - INTERVAL '90 seconds')`;
  const values = [session.id, session.teacher_id];
  // In a WITH, so that PostgreSQL draws once. As a subquery it can draw again for every
  // row it compares, and then marks two students, or none.
  const one = () => query(
    `WITH n AS MATERIALIZED (SELECT ctid FROM classpulse_session_students WHERE ${there} AND picked_at IS NULL ORDER BY random() LIMIT 1 FOR UPDATE)
     UPDATE classpulse_session_students s SET picked_at = now() FROM n
     WHERE s.ctid = n.ctid RETURNING COALESCE(s.practice_name, (SELECT COALESCE(full_name, email) FROM users WHERE id = s.student_id)) AS name`, values);
  let { rows: [picked] } = await one();
  if (!picked) {
    await query(`UPDATE classpulse_session_students SET picked_at = NULL WHERE ${there}`, values);
    ({ rows: [picked] } = await one());
  }
  if (!picked) return null;
  const { rows: [count] } = await query(
    `SELECT COUNT(*)::int AS of, COUNT(picked_at)::int AS picked FROM classpulse_session_students WHERE ${there}`, values);
  return { name: picked.name, ...count };
}

// --- Pace --------------------------------------------------------------------------
// What was asked for, as { mode, due_at }, or { error }.
function readPace({ mode, due_at: due }) {
  const own = mode === 'student_paced';
  if (!due) return { mode: own ? 'student_paced' : 'teacher_paced', due_at: null };
  const at = new Date(due);
  if (!(at > new Date())) return { error: 'Choose a time that is still to come' };
  if (at - Date.now() > MAX_DAYS_OPEN * 86_400_000) return { error: 'Choose a date within a year' };
  return { mode: 'student_paced', due_at: at };
}

async function setPace(session, pace, who) {
  // Everyone goes on from the slide that the class is on
  if (pace.mode === 'student_paced' && session.mode !== 'student_paced') {
    await query('UPDATE classpulse_session_students SET current_page_id = $2 WHERE session_id = $1', [session.id, session.current_page_id]);
  }
  // Nobody stays locked to a lesson for days
  if (pace.due_at && (session.classroom_lock_enabled || session.websites)) await pulseClass.setAccess(session, { locked: false, websites: null }, who);
  await query('UPDATE classpulse_sessions SET mode = $2, due_at = $3 WHERE id = $1', [session.id, pace.mode, pace.due_at]);
  changed(session.id);
}

// For a student at their own pace: every slide, and how many of its questions are answered.
async function slidesFor(session, studentId) {
  const { rows } = await query(
    `SELECT p.id, COUNT(q.id)::int AS questions, COUNT(r.id)::int AS answered
     FROM classpulse_pages p LEFT JOIN classpulse_questions q ON q.page_id = p.id
     LEFT JOIN classpulse_responses r ON r.question_id = q.id AND r.session_id = $2 AND r.student_id = $3
     WHERE p.lesson_id = $1 GROUP BY p.id ORDER BY p.position`, [session.lesson_id, session.id, studentId]);
  return rows;
}

// For the teacher: { questions, answered: { student: how many } }
async function progress(session) {
  const [{ rows: [{ questions }] }, { rows }] = await Promise.all([
    query('SELECT COUNT(*)::int AS questions FROM classpulse_questions q JOIN classpulse_pages p ON p.id = q.page_id WHERE p.lesson_id = $1', [session.lesson_id]),
    query('SELECT COALESCE(student_id, practice_id) AS person, COUNT(*)::int AS n FROM classpulse_responses WHERE session_id = $1 GROUP BY 1', [session.id]),
  ]);
  return { questions, answered: Object.fromEntries(rows.map(r => [r.person, r.n])) };
}

async function endOverdue() {
  const { rows } = await query(
    `UPDATE classpulse_sessions SET status = 'ended', ended_at = now() WHERE status = 'active' AND due_at <= now() RETURNING *`);
  for (const session of rows) await pulseClass.afterEnd(session);
}

// Lessons that stay open until a date, in the classes of this student
const toFinish = async studentId => (await query(
  `SELECT s.join_code AS code, l.title, c.name AS class_name, s.due_at FROM classpulse_sessions s
   JOIN class_members m ON m.class_id = s.class_id AND m.student_id = $1
   JOIN classes c ON c.id = s.class_id LEFT JOIN classpulse_lessons l ON l.id = s.lesson_id
   WHERE s.status = 'active' AND s.due_at > now() AND NOT s.is_practice ORDER BY s.due_at`, [studentId])).rows;

module.exports = { runOf, takesAnswers, control, check, checkOf, checks, clearChecks, pick, readPace, setPace, slidesFor, progress, endOverdue, toFinish };
