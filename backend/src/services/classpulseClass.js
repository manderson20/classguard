// ClassPulse lessons that run inside a class, and practice runs.
//
// A lesson started while its class is in session opens by itself on the devices of
// that class: policyResolver.js adds its address to the websites the class opens,
// and lets ClassGuard's own pages through whatever the class blocks. Students in
// the Penalty Box or in a locked test don't get it. It ends with the class.
const { query } = require('../db');
const redis = require('../redis');
const events = require('../events');
const { publicUrl } = require('./publicUrl');
const siteMove = require('./siteMove');
const { lockerName } = require('./screenLock');
const { KINDS } = require('./classpulseAnswers');
const { HOSTS: VIDEO_HOSTS, toOpen } = require('./classpulseVideo');
const { keep } = require('./classpulseTaught');
const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });

const classKey = classId => `classpulse:class:${classId}:session`;

// The lesson that is open in a class session, as students' devices need it.
async function openIn(lessonSessionId) {
  const { rows: [session] } = await query(
    `SELECT id, join_code, websites FROM classpulse_sessions WHERE lesson_session_id = $1 AND status = 'active' AND NOT is_practice
     ORDER BY started_at DESC LIMIT 1`, [lessonSessionId]);
  if (!session) return null;
  const { url } = await publicUrl();
  const base = url.replace(/\/+$/, '');
  if (!URL.canParse(base)) return null;
  const host = new URL(base).hostname;
  // During a change of address, a student's Chrome can still be on the other one.
  const names = await siteMove.names();
  return { url: `${base}/pulse/${session.join_code}`, hosts: names.includes(host) ? names : [host], websites: session.websites, videos: await toOpen(session.id) };
}

async function runningClass(classId) {
  const { rows: [lesson] } = await query('SELECT id FROM lesson_sessions WHERE class_id = $1 AND is_active LIMIT 1', [classId]);
  return lesson?.id || null;
}

// A lesson that is open goes on in the class that starts now: one from the class
// before it, or one that was started in the last half hour.
const adopt = (classId, lessonSessionId) => query(
  `UPDATE classpulse_sessions SET lesson_session_id = $2 WHERE class_id = $1 AND status = 'active' AND due_at IS NULL
     AND (lesson_session_id IS NOT NULL OR started_at > NOW() - INTERVAL '30 minutes')`, [classId, lessonSessionId]);

// The students of a class read their policy again, which opens or closes the lesson.
async function tellClass(classId) {
  const { invalidatePoliciesForClass } = require('./policyResolver'); // it needs openIn() from here
  for (const studentId of await invalidatePoliciesForClass(classId)) events.emit('policy:updated', { studentId });
}

async function studentsOf(session) {
  const { rows } = await query(
    `SELECT student_id FROM classpulse_session_students WHERE session_id = $1 AND student_id IS NOT NULL
     UNION SELECT student_id FROM class_members WHERE class_id = $2`, [session.id, session.class_id]);
  return rows.map(r => r.student_id);
}

// Where the students of the class are: { absent, elsewhere }. Absent are those who didn't
// open the lesson, and what is known about why. Elsewhere is the page that a student in
// Chrome looks at instead of the lesson: { studentId: { title, url } }.
async function whereabouts(session) {
  const { snapshot } = require('./liveClass');
  const [{ rows }, { students }] = await Promise.all([
    query(
      `SELECT u.id, u.full_name, EXISTS (SELECT 1 FROM penalty_box pb WHERE pb.student_id = u.id AND pb.released_at IS NULL
                AND (pb.expires_at IS NULL OR pb.expires_at > now())) AS penalty_box,
              EXISTS (SELECT 1 FROM lockdown_sessions t WHERE t.student_id = u.id AND t.status = 'active') AS in_test
       FROM class_members cm JOIN users u ON u.id = cm.student_id
       WHERE cm.class_id = $1 AND u.id NOT IN (SELECT student_id FROM classpulse_session_students WHERE session_id = $2 AND student_id IS NOT NULL)
       ORDER BY u.full_name`, [session.class_id, session.id]),
    snapshot(session.class_id),
  ]);
  return {
    absent: rows.map(s => ({ ...s, online: !!students[s.id]?.online })),
    elsewhere: Object.fromEntries(Object.entries(students).filter(([, s]) => s.online && s.page?.url && !onLesson(s.page.url))
      .map(([id, { page }]) => [id, { title: page.title, url: page.url }])),
  };
}
const onLesson = url => typeof url === 'string' && url.includes('/pulse/');

// --- What students can do besides the lesson ------------------------------------------
// access: 'lesson' (nothing else), 'websites' (also the ones the teacher picks) or 'tab'
// (everything the class allows). Returns what classpulse_sessions keeps of it.
async function readAccess(userId, { access = 'tab', filter_id: filterId, websites } = {}, inClass) {
  if (!['lesson', 'websites', 'tab'].includes(access)) throw fail(400, "access must be 'lesson', 'websites' or 'tab'");
  if (access !== 'websites') return { locked: access === 'lesson', websites: null };
  if (!inClass) throw fail(409, 'Websites can only be chosen for a class that is in session');
  const { lessonFields } = require('./teacherFilters'); // it needs policyResolver.js, which needs openIn()
  const fields = await lessonFields(userId, filterId ? { filter_id: filterId } : { restriction_mode: 'focus', allowed_domains: websites });
  if (fields.restriction_mode !== 'focus') throw fail(400, 'Choose a filter that allows only its websites');
  if (!fields.allowed_domains.length) throw fail(400, 'Add at least one website');
  const { filter_id = null, filter_name = null, allowed_domains, open_urls } = fields;
  return { locked: false, websites: { filter_id, filter_name, allowed_domains, open_urls } };
}

// What this teacher chose the last time.
async function lastAccess(userId) {
  const { rows: [last] } = await query(
    `SELECT classroom_lock_enabled AS locked, websites FROM classpulse_sessions WHERE teacher_id = $1 AND NOT is_practice AND due_at IS NULL
     ORDER BY started_at DESC LIMIT 1`, [userId]);
  return { access: last?.locked ? 'lesson' : last?.websites ? 'websites' : 'tab', websites: last?.websites || null };
}

async function setAccess(session, { locked, websites }, who) {
  const kept = websites && JSON.stringify(websites);
  const { rows: [now] } = await query(
    `UPDATE classpulse_sessions SET classroom_lock_enabled = $2, websites = $3 WHERE id = $1 AND status = 'active' RETURNING *`, [session.id, locked, kept]);
  if (!now) throw fail(409, 'This lesson is over');
  if (now.lesson_session_id && JSON.stringify(session.websites) !== JSON.stringify(now.websites)) await tellClass(now.class_id);
  // Also when it was locked already: it reaches students who came since
  if (locked) await lock(now, who);
  else if (session.classroom_lock_enabled) await releaseLock(now, who);
  events.emit('classpulse:lock_changed', { sessionId: now.id, locked, joinCode: now.join_code });
}

// Students with a lock that a teacher set for another reason. A lesson leaves it alone.
async function lockedByOthers(students) {
  const { rows } = await query('SELECT student_id FROM screen_lock_history WHERE ended_at IS NULL AND NOT classpulse AND student_id = ANY($1)', [students]);
  return new Set(rows.map(r => r.student_id));
}

const lockFor = (session, lockedBy) => ({
  // allowPulse tells the extension to open the lesson and keep it free of the
  // lock, or the lock would cover the page that students answer on
  lockedBy, message: 'You’re in a WingBeat lesson. Go back to the tab with the lesson.',
  targetPath: `/pulse/${session.join_code}`, allowPulse: true,
});

// A lock that this student's device missed, because it was off or asleep. Not one
// that a staff member ended for this student.
async function missedLock(studentId) {
  const { rows: [session] } = await query(
    `SELECT s.*, h.staff_id FROM screen_lock_history h
     JOIN classpulse_sessions s ON s.class_id = h.class_id AND s.status = 'active' AND s.classroom_lock_enabled AND NOT s.is_practice
     WHERE h.student_id = $1 AND h.ended_at IS NULL AND h.classpulse ORDER BY s.started_at DESC LIMIT 1`, [studentId]);
  if (!session || !await isFree(session, studentId)) return null;
  return { ...lockFor(session, await lockerName(session.staff_id)), again: true };
}

async function isFree(session, studentId) {
  const { mode, lessonSessionId } = await require('./policyResolver').resolvePolicy(studentId);
  return !['lockdown', 'penalty_box'].includes(mode) && (!lessonSessionId || lessonSessionId === session.lesson_session_id);
}

// Keeps students on the lesson. Not those in a locked test, in the Penalty Box or in
// another class that is going on, or locked by a teacher already: that comes first.
// only: these students.
async function lock(session, who, only) {
  const lockedBy = await lockerName(who.staffId);
  const students = only || await studentsOf(session);
  const others = await lockedByOthers(students);
  let count = 0;
  for (const studentId of students.filter(id => !others.has(id))) {
    if (!await isFree(session, studentId)) continue;
    events.emit('teacher:lock_request', { studentId, ...who, classId: session.class_id, ...lockFor(session, lockedBy) });
    count += 1;
  }
  return count;
}

// A student who opens the page of a locked lesson: late, or after a reload. Someone
// whom staff unlocked stays unlocked until the teacher locks the lesson again.
async function lockLate(session, studentId) {
  const { rows: [last] } = await query(
    `SELECT h.ended_how FROM screen_lock_history h
     JOIN classpulse_sessions s ON s.id = $2 AND h.class_id IS NOT DISTINCT FROM s.class_id
       AND h.locked_at >= s.started_at - interval '1 minute' -- two servers' clocks
     WHERE h.student_id = $1 AND h.classpulse ORDER BY h.locked_at DESC LIMIT 1`, [studentId, session.id]);
  if (!['override', 'teacher'].includes(last?.ended_how)) await lock(session, { staffId: session.teacher_id }, [studentId]);
}

async function releaseLock(session, who = {}) {
  const students = await studentsOf(session);
  const others = await lockedByOthers(students);
  for (const studentId of students) if (!others.has(studentId)) events.emit('teacher:unlock_request', { studentId, how: 'classpulse', ...who });
}

// What is left to do for a session that was just set to 'ended'.
async function afterEnd(session, who = {}) {
  await redis.del(`classpulse:session:${session.id}:offtask`).catch(() => {});
  if (session.class_id) {
    const key = classKey(session.class_id);
    if (await redis.get(key).catch(() => null) === session.id) await redis.del(key).catch(() => {});
  }
  // Nobody stays locked to a lesson that is over
  if (session.classroom_lock_enabled && !session.is_practice) await releaseLock(session, who);
  if (!session.is_practice) await keep(session).catch(err => console.error('[classpulse] The lesson could not be kept as it was:', err.message));
  events.emit('classpulse:session_ended', { sessionId: session.id, classId: session.class_id });
  if (session.is_practice) await query('DELETE FROM classpulse_sessions WHERE id = $1 AND is_practice', [session.id]);
  else if (session.lesson_session_id) await tellClass(session.class_id);
}

// Ends what still runs in this class. With the class over, only what was started
// in it: a lesson that students joined with a code goes on. So does one that is
// open until a date.
async function endForClass(classId, { classOver = false, ...who } = {}) {
  const { rows } = await query(
    `UPDATE classpulse_sessions SET status = 'ended', ended_at = now()
     WHERE class_id = $1 AND status = 'active' AND due_at IS NULL
       AND (NOT $2 OR lesson_session_id IN (SELECT id FROM lesson_sessions WHERE class_id = $1 AND NOT is_active))
     RETURNING *`, [classId, classOver]);
  for (const session of rows) await afterEnd(session, who);
}

// --- Practice runs ------------------------------------------------------------------
const PEOPLE = ['Avery', 'Blake', 'Casey', 'Devon', 'Emerson', 'Finley', 'Harper', 'Jordan'];

async function startPractice(sessionId, teacherId) {
  const { rows: old } = await query(
    'DELETE FROM classpulse_sessions WHERE is_practice AND teacher_id = $1 AND id <> $2 RETURNING id', [teacherId, sessionId]);
  for (const { id } of old) events.emit('classpulse:session_ended', { sessionId: id });
  await query(
    `INSERT INTO classpulse_session_students (session_id, practice_id, practice_name)
     SELECT $1, gen_random_uuid(), name FROM unnest($2::text[]) AS name`, [sessionId, PEOPLE]);
}

const WORDS = {
  short_answer: ['I think it is the second one, because of what we read.', 'Not sure yet, but my guess is that both are true.', 'It changes when it gets warmer.',
    'Because the two sides have to stay the same.', 'I would say yes, most of the time.', 'It reminds me of what we did last week.', 'The first step matters the most.', 'I need to look at it again.'],
  exit_ticket: ['I learned a new way to solve it.', 'The example at the start helped me.', 'I still have a question about the last part.', 'I can explain it to a friend now.',
    'The drawing made it clear.', 'I want to practice this once more.', 'It was easier than I thought.', 'I liked comparing our answers.'],
};
const between = (min, max) => Math.round(min + Math.random() * (max - min));
const pick = list => list[Math.floor(Math.random() * list.length)];

// One believable answer. nth: which of the made-up students it is, from 0.
function madeUpAnswer(question, options, nth) {
  const { question_type: kind, settings = {} } = question;
  const good = nth % 4 !== 3; // three out of four get it right
  const answer = { response_type: KINDS[kind], text_value: null, option_ids: [], numeric_value: null, drawing_data: null };
  if (answer.response_type === 'choice') {
    if (!options.length) return null;
    const fitting = options.filter(o => o.is_correct === good);
    answer.option_ids = [(kind === 'poll' || !options.some(o => o.is_correct) || !fitting.length ? pick(options) : pick(fitting)).id];
  } else if (kind === 'number') {
    const right = settings.answer;
    answer.numeric_value = right === undefined ? between(1, 10) : good ? right : right + pick([-2, -1, 1, 2]) * Math.max(1, (settings.margin || 0) * 2);
  } else if (kind === 'drag') {
    answer.drawing_data = JSON.stringify({ places: (settings.markers || ['']).map((_, i) => ({ i, x: between(250, 750), y: between(120, 440) })) });
  } else if (kind === 'draw') {
    const x = between(200, 650), y = between(130, 350), r = between(50, 110), c = nth % 5;
    const circle = Array.from({ length: 25 }, (_, i) => [x + r * Math.cos(i / 3.8) + between(-3, 3), y + r * Math.sin(i / 3.8) + between(-3, 3)].map(Math.round)).flat();
    answer.drawing_data = JSON.stringify({ items: [{ c, p: circle }, ...(nth % 2 ? [{ c, t: pick(['Here', 'This part', 'Why?']), x: x + r + 10, y }] : [])] });
  } else if (WORDS[kind]) {
    const { max_chars: most = 500, accept = [] } = settings;
    answer.text_value = (good && accept.length ? pick(accept) : WORDS[kind][nth % WORDS[kind].length]).slice(0, most);
    if (kind === 'exit_ticket') { // the page sends how it went in front of the words
      answer.numeric_value = good ? pick([3, 4]) : 2;
      answer.text_value = `Rating: ${answer.numeric_value}/4 — ${answer.text_value}`;
    }
  } else return null; // a kind from an older release
  return answer;
}

const FEELINGS = ['got_it', 'got_it', 'not_sure', 'got_it', 'lost', 'got_it', 'not_sure', 'got_it'];
// One of them taps the quick check now and then
async function practiceCheck(sessionId) {
  const { rowCount } = await query(
    `INSERT INTO classpulse_checks (session_id, person, feeling)
     SELECT $1, s.practice_id, ($2::text[])[1 + floor(random() * $3)::int] FROM classpulse_session_students s
     WHERE s.session_id = $1 AND s.practice_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM classpulse_checks c WHERE c.session_id = $1 AND c.person = s.practice_id)
     ORDER BY random() LIMIT 1`, [sessionId, FEELINGS, FEELINGS.length]);
  if (rowCount) events.emit('classpulse:check_changed', { sessionId });
}

// The next made-up student answers the open slide, or any slide when students go at
// their own pace. Returns how many answers are left.
async function practiceAnswer(session) {
  const { rows: [next] } = await query(
    `SELECT q.id, q.question_type, q.settings, q.page_id, s.practice_id, s.nth::int, COUNT(*) OVER ()::int AS waiting
     FROM classpulse_questions q JOIN classpulse_pages p ON p.id = q.page_id
     CROSS JOIN (SELECT practice_id, ROW_NUMBER() OVER (ORDER BY practice_name) - 1 AS nth
                 FROM classpulse_session_students WHERE session_id = $1 AND practice_id IS NOT NULL) s
     WHERE (q.page_id = $2 OR ($3 AND p.lesson_id = $4))
       AND ($3 OR p.video IS NULL OR EXISTS (SELECT 1 FROM classpulse_video_runs v WHERE v.session_id = $1 AND v.question_id = q.id))
       AND NOT EXISTS (SELECT 1 FROM classpulse_slide_runs o WHERE o.session_id = $1 AND o.page_id = q.page_id AND o.closes_at <= now())
       AND NOT EXISTS (SELECT 1 FROM classpulse_responses r WHERE r.session_id = $1 AND r.question_id = q.id AND r.practice_id = s.practice_id)
     ORDER BY CASE WHEN $3 THEN p.position + s.nth % 3 ELSE 0 END, s.nth, q.position LIMIT 1`,
    [session.id, session.current_page_id, session.mode === 'student_paced', session.lesson_id]);
  if (Math.random() < 0.4) await practiceCheck(session.id);
  await query('UPDATE classpulse_session_students SET last_seen_at = now() WHERE session_id = $1 AND practice_id IS NOT NULL', [session.id]);
  if (!next) return 0;
  await query('UPDATE classpulse_session_students SET current_page_id = $3 WHERE session_id = $1 AND practice_id = $2', [session.id, next.practice_id, next.page_id]);
  const { rows: options } = await query('SELECT id, is_correct FROM classpulse_question_options WHERE question_id = $1 ORDER BY position', [next.id]);
  const answer = madeUpAnswer(next, options, next.nth);
  if (!answer) return 0;
  await query(
    `INSERT INTO classpulse_responses (session_id, question_id, practice_id, response_type, text_value, option_ids, numeric_value, drawing_data)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING`,
    [session.id, next.id, next.practice_id, answer.response_type, answer.text_value, answer.option_ids, answer.numeric_value, answer.drawing_data]);
  events.emit('classpulse:answers_changed', { sessionId: session.id });
  return next.waiting - 1;
}

// --- Websites in a lesson -------------------------------------------------------------
// The websites that the slides point to and that would be blocked for some of the
// teacher's students: [{ host, students, of }].
async function blockedSites(lessonId, teacherId) {
  const { blockedBySchool, resolvePolicy, resolveNetworkPolicy } = require('./policyResolver');
  const dryRun = require('./dryRun');
  const { rows: pages } = await query('SELECT title, body, student_instructions, video, website FROM classpulse_pages WHERE lesson_id = $1', [lessonId]);
  const text = pages.map(p => [p.title, p.body, p.student_instructions, p.website?.url].join(' ')).join(' ');
  const videos = pages.flatMap(p => VIDEO_HOSTS[p.video?.kind] || []);
  const hosts = [...new Set([...videos, ...(text.match(/https?:\/\/[^\s<>"')\]]+/gi) || []).filter(u => URL.canParse(u)).map(u => new URL(u).hostname)])].slice(0, 20);
  if (!hosts.length) return [];
  const { rows: students } = await query(
    `SELECT DISTINCT cm.student_id AS id FROM class_members cm JOIN class_staff cs ON cs.class_id = cm.class_id
     JOIN classes c ON c.id = cm.class_id WHERE cs.user_id = $1 AND c.archived_at IS NULL LIMIT 300`, [teacherId]);
  const counts = Object.fromEntries(hosts.map(h => [h, 0]));
  const onNetwork = await blockedBySchool(hosts, await resolveNetworkPolicy());
  const seen = new Map(); // most students share a policy
  for (const { id } of students) {
    if (await dryRun.isOn(id)) continue;
    const policy = await resolvePolicy(id);
    // What the school blocks, whatever class is going on right now
    const plain = policy.mode === 'lesson'
      ? { ...policy, mode: policy.schoolOpen ? 'open' : 'standard', resolvedAllowDomains: policy.schoolAllowDomains } : policy;
    const key = JSON.stringify([plain.mode, plain.defaultAction, plain.resolvedAllowDomains, plain.resolvedDenyDomains, plain.blockedCategories, plain.blocklistIds]);
    if (!seen.has(key)) seen.set(key, await blockedBySchool(hosts, plain));
    const opened = (policy.siteAccess || []).map(s => s.host);
    for (const h of hosts) if (seen.get(key).includes(h) || (onNetwork.includes(h) && !opened.includes(h))) counts[h] += 1;
  }
  return hosts.filter(h => counts[h]).map(h => ({ host: h, students: counts[h], of: students.length }));
}

module.exports = { classKey, openIn, runningClass, adopt, tellClass, studentsOf, whereabouts, onLesson, readAccess, lastAccess, setAccess, missedLock, lock, lockLate, releaseLock, afterEnd, endForClass, startPractice, practiceAnswer, madeUpAnswer, blockedSites, PEOPLE };
