const { Router } = require('express');
const { query, withTransaction } = require('../db');
const { authenticate } = require('../middleware/auth');
const { requirePermission, ownClassesOnly } = require('../middleware/permissions');
const { generateUniqueJoinCode, calcPulseScore, aggregateResponses, buildSessionReport } = require('../services/classpulse');
const { readWork, KINDS, WITH_OPTIONS, cleanSettings, cleanPoints, cleanTries, triesOf, worth, resultOf, forStudents, readAnswer, parseDrawing, addInk, isRight, rightAnswer } = require('../services/classpulseAnswers');
const { drawingAllowed, cleanOptions, saveOptions } = require('../services/classpulseQuestions');
const cards = require('../services/classpulseCards');
const pulseClass = require('../services/classpulseClass');
const run = require('../services/classpulseRun');
const video = require('../services/classpulseVideo');
const { snapshot } = require('../services/liveClass');
const { answerError } = require('../services/teacherFilters');
const { resolvePolicy } = require('../services/policyResolver');
const events = require('../events');
const crypto = require('crypto');
const fs = require('fs');
const multer = require('multer');
const googleSlides = require('../services/googleSlides');
const sounds = require('../services/lessonSounds');
const ready = require('../services/readySlides');
const { CLASS } = require('../services/gradebook');
const { can } = require('../services/permissions');

const MAX_PAGE_IMAGE_BYTES = 10 * 1024 * 1024;
const pageImageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PAGE_IMAGE_BYTES } });
const PNG_SIG  = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const JPEG_SIG = Buffer.from([0xff, 0xd8, 0xff]);
const redis  = require('../redis');

const by = req => ({ staffId: req.user.userId, adminId: req.user.impersonatedBy?.id });

const router = Router();

// A page with its questions as students may see them: what the right answer is only
// once the teacher shows it.
// session: { id, mode }. Of a video that the class watches together, only the question
// that is open. whole: also what only the server may know, for forStudent().
async function studentPage(pageId, session, whole) {
  const sessionId = session.id;
  const { rows: [page] } = await query(
    `SELECT id, position, content_type, title, body, student_instructions, image_url, video, website, audio
     FROM classpulse_pages WHERE id = $1`,
    [pageId]
  );
  if (!page) return null;
  const [ink, now, open, { rows: all }, { rows: options }] = await Promise.all([
    inkOn(sessionId, pageId),
    run.runOf(sessionId, pageId),
    page.video ? video.openQuestion(session, pageId) : undefined,
    query(
      `SELECT id, question_type, prompt, settings, position, points::float AS points, tries, off_per_try::float AS off_per_try,
              lowest_score::float AS lowest_score, at_seconds::float AS at_seconds
       FROM classpulse_questions WHERE page_id = $1 ORDER BY at_seconds NULLS LAST, position`,
      [pageId]
    ),
    query(
      `SELECT o.id, o.text, o.position, o.question_id, o.is_correct
       FROM classpulse_question_options o
       JOIN classpulse_questions q ON q.id = o.question_id
       WHERE q.page_id = $1 ORDER BY o.position`,
      [pageId]
    ),
  ]);
  const questions = open === undefined ? all : all.filter(q => q.id === open);
  const own = id => options.filter(o => o.question_id === id);
  if (whole) whole.questions = questions.map(q => ({ ...q, options: own(q.id), right_ids: own(q.id).filter(o => o.is_correct).map(o => o.id) }));
  const drawing = questions.some(q => q.question_type === 'draw') ? await drawingAllowed() : true;
  return {
    ...page,
    audio: sounds.forPage(page.audio),
    ...(page.video && { video: { together: open !== undefined, kind: page.video.kind, number: all.findIndex(q => q.id === open) + 1, of: all.length } }),
    ink,
    run: now,
    questions: questions.map(({ tries: _tries, off_per_try: _off, lowest_score: _lowest, ...q }) => ({
      ...q,
      max_tries: triesOf({ ...q, tries: _tries }, own(q.id), !!page.video),
      worth: worth(q),
      ...(now.revealed && { right: rightAnswer(q, own(q.id)) }),
      settings: forStudents(q.settings),
      ...(q.question_type === 'draw' && !drawing && { turned_off: true }),
      options: own(q.id).map(({ id, text, position }) => ({ id, text, position })),
    })),
  };
}

async function inkOn(sessionId, pageId) {
  const { rows: [ink] } = await query(`SELECT version, items FROM classpulse_ink WHERE session_id = $1 AND page_id = $2`, [sessionId, pageId]);
  return ink || { version: 0, items: [] };
}

// ---------------------------------------------------------------------------
// Public / student-accessible routes (BEFORE the teacher-auth gate)
// ---------------------------------------------------------------------------

// GET /classpulse/join/:code — validate join code, return session + current page
// No auth required — join code is the gate.
router.get('/join/:code', async (req, res) => {
  const { code } = req.params;
  const { rows: [session] } = await query(
    `SELECT s.id, s.mode, s.status, s.join_code, s.current_page_id,
            l.title AS lesson_title, l.kind,
            u.full_name AS teacher_name,
            c.name AS class_name
     FROM classpulse_sessions s
     LEFT JOIN classpulse_lessons l ON l.id = s.lesson_id
     JOIN users u ON u.id = s.teacher_id
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE s.join_code = $1 AND s.status = 'active'`,
    [code.toUpperCase()]
  );
  if (!session) return res.status(404).json({ error: 'Session not found or has ended' });

  const currentPage = session.current_page_id ? await studentPage(session.current_page_id, session) : null;
  res.json({ session, currentPage });
});

// POST /classpulse/join/:code — student joins session (requires ClassGuard JWT)
router.post('/join/:code', authenticate, async (req, res) => {
  const { code } = req.params;
  const { userId } = req.user;

  const { rows: [session] } = await query(
    `SELECT id, teacher_id, class_id, lesson_session_id, current_page_id, join_code, classroom_lock_enabled
     FROM classpulse_sessions
     WHERE join_code = $1 AND status = 'active' AND (NOT is_practice OR teacher_id = $2)`,
    [code.toUpperCase(), userId]
  );
  if (!session) return res.status(404).json({ error: 'Session not found or has ended' });

  await query(
    `INSERT INTO classpulse_session_students (session_id, student_id)
     VALUES ($1, $2)
     ON CONFLICT (session_id, student_id)
     DO UPDATE SET last_seen_at = now(), status = 'active'`,
    [session.id, userId]
  );

  const { rows: [student] } = await query(
    `SELECT full_name FROM users WHERE id = $1`, [userId]
  );

  // Notify teacher dashboard
  events.emit('classpulse:student_joined', {
    sessionId: session.id,
    studentId: userId,
    studentName: student?.full_name || 'Student',
  });

  // Focus lock is already engaged for this session — apply it to this (late)
  // joiner too, or only students who were present when the teacher clicked
  // Lock would ever be locked.
  if (session.classroom_lock_enabled) {
    await pulseClass.lockLate(session, userId);
  }

  res.json({ session_id: session.id, current_page_id: session.current_page_id });
});

// Flashcards: a student who joined sees the cards, marks them, and writes examples.
const joinedCards = async (req, res, next) => {
  const { rows: [session] } = await query(
    `SELECT s.id, s.status, s.lesson_id, s.cards_step FROM classpulse_sessions s
     JOIN classpulse_lessons l ON l.id = s.lesson_id AND l.kind = 'cards'
     JOIN classpulse_session_students ss ON ss.session_id = s.id AND ss.student_id = $2
     WHERE s.id::text = $1`, [req.params.id, req.user.userId]);
  if (!session) return res.status(404).json({ error: 'Flashcards not found' });
  if (session.status !== 'active') return req.method === 'GET' ? res.json({ ended: true }) : res.status(409).json({ error: 'The lesson is over' });
  req.cardSession = session;
  next();
};

router.get('/sessions/:id/cards', authenticate, joinedCards, async (req, res) => {
  res.json({ ...await cards.forStudent(req.cardSession, req.user.userId), drawing_allowed: await drawingAllowed() });
});

router.post('/sessions/:id/cards/:cardId', authenticate, joinedCards, async (req, res) => {
  const ok = await cards.mark(req.cardSession, req.params.cardId, req.user.userId, req.body.known === true);
  if (!ok) return res.status(404).json({ error: 'Card not found' });
  res.status(204).end();
});

router.put('/sessions/:id/cards/:cardId/example', authenticate, joinedCards, async (req, res) => {
  if (req.body.drawing && !await drawingAllowed()) return res.status(403).json({ error: 'Your school has turned off drawing' });
  const { error } = await cards.writeExample(req.cardSession, req.params.cardId, req.user.userId, req.body);
  if (error) return res.status(400).json({ error });
  res.status(204).end();
});

// What a student who joined sees: the open slide, or at their own pace the one they are on.
async function forStudent(session, userId) {
  const own = session.mode === 'student_paced';
  const whole = {};
  const [page, check, slides, { rows: [running] }] = await Promise.all([
    (own && session.my_page_id) || session.current_page_id ? studentPage((own && session.my_page_id) || session.current_page_id, session, whole) : null,
    run.checkOf(session.id, userId),
    own && session.kind !== 'cards' ? run.slidesFor(session, userId) : null,
    query('SELECT 1 FROM lesson_sessions WHERE id = $1 AND is_active', [session.lesson_session_id]),
  ]);
  const around = { check, due_at: session.due_at, with_teacher: !session.due_at || !!running, ...(slides && { slides }) };
  if (!page) return { page: null, ...around };

  // What this student answered before, so that they can come back and change it
  const { rows: mine } = await query(
    `SELECT r.question_id, r.text_value, r.numeric_value, r.option_ids, r.drawing_data, r.tries, r.tried, r.work
     FROM classpulse_responses r JOIN classpulse_questions q ON q.id = r.question_id
     WHERE r.session_id = $1 AND r.student_id = $2 AND q.page_id = $3`, [session.id, userId, page.id]);
  // On a video of their own, students hear what is right when the teacher wants them to
  const player = page.video && !page.video.together ? await videoOf(session, page.id, userId) : null;
  const { show_right: show } = player?.options || {};
  const showRight = show === 'last_try' || (show === 'end' && page.questions.every(q => mine.some(m => m.question_id === q.id)));
  return {
    ...around,
    page: {
      ...page,
      ...(player && { video: { ...page.video, ...player } }),
      questions: page.questions.map(q => {
        const r = mine.find(m => m.question_id === q.id);
        const all = whole.questions.find(w => w.id === q.id);
        const result = r && q.max_tries ? resultOf(all, r, q.max_tries, showRight || page.run.revealed) : null;
        return {
          ...q,
          already_responded: !!r,
          my_answer: r ? { text_value: r.text_value, numeric_value: r.numeric_value, option_ids: r.option_ids, drawing: parseDrawing(r.drawing_data), work: r.work } : null,
          ...(r && page.run.revealed && { mine_right: isRight(all, r) }),
          ...(result && { result }),
          ...(result?.done && showRight && { right: rightAnswer(all, all.options) }),
        };
      }),
    },
  };
}

async function videoOf(session, pageId, userId) {
  const { rows: [page] } = await query('SELECT id, video FROM classpulse_pages WHERE id = $1', [pageId]);
  const [player, progress] = await Promise.all([video.forPlayer(page), video.progressOf(session.id, pageId, userId)]);
  return { ...player, progress };
}

const joined = async (req, res, next) => {
  const { rows: [session] } = await query(
    `SELECT s.id, s.status, s.mode, s.due_at, s.lesson_id, s.lesson_session_id, s.current_page_id, ss.current_page_id AS my_page_id, l.kind
     FROM classpulse_sessions s JOIN classpulse_session_students ss ON ss.session_id = s.id AND ss.student_id = $2
     LEFT JOIN classpulse_lessons l ON l.id = s.lesson_id WHERE s.id::text = $1`, [req.params.id, req.user.userId]);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  if (session.status !== 'active') return req.method === 'GET' ? res.json({ ended: true }) : res.status(409).json({ error: 'The lesson is over' });
  req.pulse = session;
  next();
};

// GET /classpulse/sessions/:id/current — the slide of a student who joined
router.get('/sessions/:id/current', authenticate, joined, async (req, res) => {
  res.json(await forStudent(req.pulse, req.user.userId));
});

// At their own pace, a student opens another slide
router.post('/sessions/:id/my-slide', authenticate, joined, async (req, res) => {
  if (req.pulse.mode !== 'student_paced') return res.status(409).json({ error: 'Your teacher chooses the slide' });
  const { rows: [page] } = await query(
    `UPDATE classpulse_session_students ss SET current_page_id = p.id, last_seen_at = now() FROM classpulse_pages p
     WHERE ss.session_id = $1 AND ss.student_id = $2 AND p.id::text = $3 AND p.lesson_id = $4 RETURNING p.id`,
    [req.pulse.id, req.user.userId, String(req.body.page_id), req.pulse.lesson_id]);
  if (!page) return res.status(404).json({ error: 'Slide not found' });
  events.emit('classpulse:check_changed', { sessionId: req.pulse.id });
  res.json(await forStudent({ ...req.pulse, my_page_id: page.id }, req.user.userId));
});

// How far a student is in a video at their own pace
router.post('/sessions/:id/my-video', authenticate, joined, async (req, res) => {
  if (req.pulse.mode !== 'student_paced') return res.status(409).json({ error: 'The class watches together' });
  const { error, ...saved } = await video.saveProgress(req.pulse, req.user.userId, req.body);
  if (error) return res.status(409).json({ error });
  res.json(saved);
});

// Got It, Not Sure or Lost, or nothing again
router.post('/sessions/:id/check', authenticate, joined, async (req, res) => {
  if (!await run.check(req.pulse.id, req.user.userId, req.body.feeling ?? null)) return res.status(400).json({ error: 'Choose how it is going' });
  res.status(204).end();
});

// POST /classpulse/sessions/:id/response — student submits a response
router.post('/sessions/:id/response', authenticate, async (req, res) => {
  const { id: sessionId } = req.params;
  const { userId } = req.user;
  const { question_id } = req.body;

  if (!question_id) return res.status(400).json({ error: 'question_id is required' });

  // Verify session is active and student is joined
  const { rows: [session] } = await query(
    `SELECT s.id, s.class_id, s.lesson_id, s.mode FROM classpulse_sessions s
     JOIN classpulse_session_students ss ON ss.session_id = s.id AND ss.student_id = $2
     WHERE s.id = $1 AND s.status = 'active'`,
    [sessionId, userId]
  );
  if (!session) return res.status(403).json({ error: 'Not joined to this session or session ended' });

  // Verify the question belongs to this session's lesson
  const { rows: [question] } = await query(
    `SELECT q.question_type, q.settings, q.points::float AS points, q.tries, q.off_per_try::float AS off_per_try, q.lowest_score::float AS lowest_score,
            q.page_id, p.video,
            ARRAY(SELECT o.id::text FROM classpulse_question_options o WHERE o.question_id = q.id) AS option_ids,
            ARRAY(SELECT o.id::text FROM classpulse_question_options o WHERE o.question_id = q.id AND o.is_correct) AS right_ids
     FROM classpulse_questions q
     JOIN classpulse_pages p ON p.id = q.page_id
     WHERE q.id = $1 AND p.lesson_id = $2`,
    [question_id, session.lesson_id]
  );
  if (!question) return res.status(400).json({ error: 'Question does not belong to this session' });
  if (question.question_type === 'draw' && !await drawingAllowed()) {
    return res.status(403).json({ error: 'Your school has turned off drawing' });
  }

  if (!await run.takesAnswers(sessionId, question_id)) return res.status(409).json({ error: 'Answers are closed' });
  if (question.video) {
    const open = await video.openQuestion(session, question.page_id);
    if (open !== undefined && open !== question_id) return res.status(409).json({ error: 'The video went on' });
  }

  const answer = readAnswer(question, req.body);
  if (answer.error) return res.status(400).json({ error: answer.error });

  // With a number of tries, each one counts, and the earlier answers are kept
  const maxTries = triesOf(question, question.right_ids.map(id => ({ id, is_correct: true })), !!question.video);
  const { rows: [before] } = maxTries
    ? await query('SELECT tries, tried, text_value, option_ids, numeric_value FROM classpulse_responses WHERE session_id = $1 AND question_id = $2 AND student_id = $3', [sessionId, question_id, userId])
    : { rows: [] };
  if (before && (isRight(question, before) || before.tries >= maxTries)) return res.status(409).json({ error: 'You have no tries left' });
  const tries = before ? before.tries + 1 : 1;
  const tried = before ? [...before.tried, { text_value: before.text_value, option_ids: before.option_ids, numeric_value: before.numeric_value }] : [];

  const { rows: [saved] } = await query(
    `INSERT INTO classpulse_responses
       (session_id, question_id, student_id, response_type, text_value, option_ids, numeric_value, drawing_data, tries, tried, work)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$12)
     ON CONFLICT (session_id, question_id, student_id)
     DO UPDATE SET
       text_value    = EXCLUDED.text_value,
       option_ids    = EXCLUDED.option_ids,
       numeric_value = EXCLUDED.numeric_value,
       drawing_data  = EXCLUDED.drawing_data,
       tries         = EXCLUDED.tries,
       tried         = EXCLUDED.tried,
       work          = EXCLUDED.work,
       submitted_at  = now()
     WHERE $11::int IS NULL OR classpulse_responses.tries = $9 - 1
     RETURNING is_hidden`,
    [sessionId, question_id, userId, answer.response_type,
     answer.text_value, answer.option_ids, answer.numeric_value, answer.drawing_data, tries, JSON.stringify(tried), maxTries, readWork(question.settings, req.body.work)]
  );
  if (!saved) return res.status(409).json({ error: 'This try was handed in already' }); // two taps at once
  const { is_hidden: isHidden } = saved;

  // Update heartbeat
  await query(
    `UPDATE classpulse_session_students SET last_seen_at = now()
     WHERE session_id = $1 AND student_id = $2`,
    [sessionId, userId]
  );

  // Get student name for dashboard fan-out
  const { rows: [student] } = await query(
    `SELECT full_name FROM users WHERE id = $1`, [userId]
  );

  // Count responses to this question for anonymous ordering
  const { rows: [{ count }] } = await query(
    `SELECT COUNT(*)::int AS count FROM classpulse_responses
     WHERE session_id = $1 AND question_id = $2 AND is_hidden = false`,
    [sessionId, question_id]
  );

  events.emit('classpulse:new_response', {
    sessionId,
    questionId:   question_id,
    studentId:    userId,
    studentName:  student?.full_name || 'Student',
    responseType: answer.response_type,
    textValue:    answer.text_value,
    optionIds:    answer.option_ids,
    isHidden,
    responseCount: count,
    classId:      session.class_id,
  });

  // What they hear about it, as the slide would say when it is opened again
  const page = maxTries ? (await forStudent({ ...session, current_page_id: question.page_id, my_page_id: question.page_id }, userId)).page : null;
  const mine = page?.questions.find(q => q.id === question_id);
  res.status(201).json({ ok: true, ...(mine?.result && { result: mine.result, right: mine.right, ...(question.video && page.video.options?.show_right === 'end' && { rights: Object.fromEntries(page.questions.filter(q => q.right).map(q => [q.id, { right: q.right, result: q.result }])) }) }) });
});

// All remaining routes require at minimum a teacher login.
// Admin-only config actions additionally gate on 'classpulse' permission.
// GET /classpulse/slide-image/:pageId — streams an imported Google Slides
// page image. Students render these on the join page, so this sits before
// the teacher gate; any authenticated user with the page id may fetch (the
// image is lesson content, not sensitive data — same exposure as the page
// body text the same routes already return).
router.get('/slide-image/:pageId', authenticate, async (req, res) => {
  const { rows: [page] } = await query(
    `SELECT image_url FROM classpulse_pages WHERE id = $1`,
    [req.params.pageId]
  );
  if (!page?.image_url) return res.status(404).json({ error: 'No image for this page' });
  const abs = googleSlides.resolveSlideImagePath(page.image_url);
  if (!abs || !fs.existsSync(abs)) return res.status(404).json({ error: 'Image file not found' });
  res.setHeader('Content-Type', page.image_url.endsWith('.jpg') ? 'image/jpeg' : 'image/png');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  fs.createReadStream(abs).pipe(res);
});

// Like a picture: pages load all of it, so it needs no address of its own
router.get('/slide-audio/:pageId', authenticate, async (req, res) => {
  const { rows: [page] } = await query('SELECT audio FROM classpulse_pages WHERE id::text = $1', [req.params.pageId]);
  const sound = sounds.find(page?.audio);
  if (!sound || !fs.existsSync(sound.path)) return res.status(404).json({ error: 'Sound not found' });
  res.sendFile(sound.path, { headers: { 'Content-Type': sound.type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } }, err => { if (err && !res.headersSent) res.status(404).end(); });
});

// An uploaded video, in parts as the player asks for them
router.get('/slide-video/:pageId', async (req, res) => {
  if (!video.mayWatch(req.params.pageId, req.query.key)) return res.status(403).json({ error: 'This video can’t be opened' });
  const { rows: [page] } = await query('SELECT video FROM classpulse_pages WHERE id::text = $1', [req.params.pageId]);
  const file = video.pathOf(page?.video);
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'Video not found' });
  res.sendFile(file, { maxAge: 43_200_000, headers: { 'Cache-Control': 'private, max-age=43200', 'X-Content-Type-Options': 'nosniff' } }, err => { if (err && !res.headersSent) res.status(404).end(); });
});

// Taking one page, question, share or flag off a lesson is an edit; only
// removing the lesson itself is a delete.
router.use(authenticate, requirePermission('lessons', { editPaths: [
  /^\/lessons\/[^/]+\/./, /^\/(pages|questions|responses|ready-slides)\//,
] }));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Their own lessons and ones shared with them. People who can act on any class: all.
async function mayOpenLesson(lessonId, req) {
  const { rows } = await query(
    `SELECT 1 FROM classpulse_lessons l WHERE l.id::text = $1 AND ($3 OR l.teacher_id = $2 OR EXISTS (
       SELECT 1 FROM classpulse_lesson_shares s WHERE s.lesson_id = l.id AND (s.shared_with = $2 OR s.shared_with IS NULL)))`,
    [String(lessonId), req.user.userId, !ownClassesOnly(req)]);
  return rows.length > 0;
}

// Verify the calling teacher owns the lesson (or may act on any class).
async function ownsLesson(lessonId, userId, anyClass) {
  if (anyClass) return true;
  const { rows } = await query(
    `SELECT 1 FROM classpulse_lessons WHERE id = $1 AND teacher_id = $2`,
    [lessonId, userId]
  );
  return rows.length > 0;
}

// The numbers of a question, which the database gives as text
const NUMBERS = 'q.points::float AS points, q.off_per_try::float AS off_per_try, q.lowest_score::float AS lowest_score, q.at_seconds::float AS at_seconds';

// Fetch a full lesson with its pages and questions (and options) in one round-trip.
async function getLessonDetail(lessonId) {
  const [{ rows: [lesson] }, { rows: pages }, { rows: questions }, { rows: options }] =
    await Promise.all([
      query(`SELECT * FROM classpulse_lessons WHERE id = $1`, [lessonId]),
      query(
        `SELECT * FROM classpulse_pages WHERE lesson_id = $1 ORDER BY position`,
        [lessonId]
      ),
      query(
        `SELECT q.*, ${NUMBERS} FROM classpulse_questions q
         JOIN classpulse_pages p ON p.id = q.page_id
         WHERE p.lesson_id = $1
         ORDER BY p.position, q.at_seconds NULLS LAST, q.position`,
        [lessonId]
      ),
      query(
        `SELECT o.* FROM classpulse_question_options o
         JOIN classpulse_questions q ON q.id = o.question_id
         JOIN classpulse_pages p ON p.id = q.page_id
         WHERE p.lesson_id = $1
         ORDER BY o.question_id, o.position`,
        [lessonId]
      ),
    ]);

  if (!lesson) return null;

  // Nest options → questions → pages
  const optsByQ = {};
  for (const o of options) {
    if (!optsByQ[o.question_id]) optsByQ[o.question_id] = [];
    optsByQ[o.question_id].push(o);
  }
  const qsByPage = {};
  for (const q of questions) {
    if (!qsByPage[q.page_id]) qsByPage[q.page_id] = [];
    qsByPage[q.page_id].push({ ...q, options: optsByQ[q.id] || [] });
  }

  return {
    ...lesson,
    ...(lesson.kind === 'cards' && { cards: await cards.cardsOf(lessonId), last_time: await cards.lastTime(lessonId) }),
    drawing_allowed: await drawingAllowed(),
    videos_allowed: await video.allowed(),
    pages: await Promise.all(pages.map(async p => ({ ...p, audio: sounds.forPage(p.audio), ...(p.video && { video: await video.forPlayer(p) }), questions: qsByPage[p.id] || [] }))),
  };
}

// ---------------------------------------------------------------------------
// Lessons — List
// ---------------------------------------------------------------------------

router.get('/lessons', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { search, tag, folder, status } = req.query;

  const { rows: policyRows } = await query(`SELECT value FROM settings WHERE key = 'classpulse_lesson_sharing'`);
  const sharingPolicy = policyRows[0]?.value || 'school_wide';
  const sharingDisabled = sharingPolicy === 'own_only' && !anyClass;

  const { rows } = await query(
    `SELECT l.*,
            u.full_name AS teacher_name,
            COUNT(DISTINCT p.id)::int AS page_count,
            (SELECT COUNT(*)::int FROM classpulse_cards c WHERE c.lesson_id = l.id) AS card_count,
            COUNT(DISTINCT q.id)::int AS question_count,
            (l.teacher_id != $1 AND NOT $7 AND EXISTS (
              SELECT 1 FROM classpulse_lesson_shares s
              WHERE s.lesson_id = l.id AND (s.shared_with = $1 OR s.shared_with IS NULL)
            )) AS is_shared_with_me
     FROM classpulse_lessons l
     JOIN users u ON u.id = l.teacher_id
     LEFT JOIN classpulse_pages p ON p.lesson_id = l.id
     LEFT JOIN classpulse_questions q ON q.page_id = p.id
     WHERE (
       l.teacher_id = $1
       OR (NOT $7 AND EXISTS (
         SELECT 1 FROM classpulse_lesson_shares s
         WHERE s.lesson_id = l.id AND (s.shared_with = $1 OR s.shared_with IS NULL)
       ))
       OR $2
     )
     AND NOT l.quick
     AND ($3::text IS NULL OR l.title ILIKE '%' || $3 || '%' OR l.description ILIKE '%' || $3 || '%')
     AND ($4::text IS NULL OR $4 = ANY(l.tags))
     AND ($5::text IS NULL OR l.folder = $5)
     AND ($6::text IS NULL OR l.status = $6)
     GROUP BY l.id, u.full_name
     ORDER BY l.updated_at DESC`,
    [userId, anyClass, search || null, tag || null, folder || null, status || null, sharingDisabled]
  );
  res.json(rows);
});

// ---------------------------------------------------------------------------
// Lessons — Create
// ---------------------------------------------------------------------------

router.post('/lessons', async (req, res) => {
  const { userId } = req.user;
  const { title, description, subject, grade_level, class_id, estimated_minutes, tags, folder } = req.body;

  if (!title?.trim()) return res.status(400).json({ error: 'title is required' });

  const { rows: [lesson] } = await query(
    `INSERT INTO classpulse_lessons
       (teacher_id, title, description, subject, grade_level, class_id, estimated_minutes, tags, folder, kind)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING *`,
    [userId, title.trim(), description || null, subject || null, grade_level || null,
     class_id || null, estimated_minutes || null, tags || [], folder || null, req.body.kind === 'cards' ? 'cards' : 'slides']
  );
  res.status(201).json(lesson);
});

// ---------------------------------------------------------------------------
// Lessons — Get detail
// ---------------------------------------------------------------------------

router.get('/lessons/:lessonId', async (req, res) => {
  const { lessonId } = req.params;

  const lesson = await getLessonDetail(lessonId);
  if (!lesson) return res.status(404).json({ error: 'Lesson not found' });

  if (!await mayOpenLesson(lessonId, req)) return res.status(403).json({ error: 'Forbidden' });

  res.json(lesson);
});

// ---------------------------------------------------------------------------
// Lessons — Update
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Google Slides import — teacher's own decks via domain-wide delegation
// ---------------------------------------------------------------------------

// Viewing as a teacher shows their ClassGuard, not the files in their Google account.
const ownGoogleFiles = (req, res, next) => (req.user.impersonatedBy
  ? res.status(403).json({ error: "Google Slides belong to the teacher's own account, so they can't be opened while viewing as them" })
  : next());

router.get('/google-slides/presentations', ownGoogleFiles, async (req, res) => {
  try {
    const files = await googleSlides.listPresentations(req.user.email, req.query.search || '');
    res.json(files);
  } catch (err) {
    // Common, actionable failures: API not enabled on the GCP project, scope
    // missing from the delegation grant, or a non-Workspace account.
    res.status(502).json({ error: `Google Slides listing failed: ${err.message}` });
  }
});

router.post('/lessons/:lessonId/import-slides', ownGoogleFiles, async (req, res) => {
  const { userId, email } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { lessonId } = req.params;
  const { presentation_id } = req.body;

  if (!presentation_id) return res.status(400).json({ error: 'presentation_id is required' });
  if (!await ownsLesson(lessonId, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  try {
    const result = await googleSlides.importPresentation(email, presentation_id, lessonId);
    res.status(201).json(result);
  } catch (err) {
    res.status(502).json({ error: `Slides import failed: ${err.message}` });
  }
});

const studentsIn = async lessonId => (await query(
  "SELECT 1 FROM classpulse_sessions WHERE lesson_id = $1 AND status = 'active' AND NOT is_practice LIMIT 1", [lessonId])).rows.length > 0;

// Open in ClassGuard, from the panel in Google Slides: the person's own lesson with
// this presentation, brought up to date, or a new one.
router.post('/open-slides', ownGoogleFiles, async (req, res) => {
  const { userId, email } = req.user;
  const deck = req.body.presentation_id;
  if (typeof deck !== 'string' || !/^[\w-]{20,200}$/.test(deck)) return res.status(400).json({ error: 'That isn’t a Google Slides presentation' });
  const { rows: [old] } = await query(
    `SELECT id FROM classpulse_lessons l WHERE teacher_id = $1 AND status <> 'archived' AND (google_presentation_id = $2
       OR EXISTS (SELECT 1 FROM classpulse_pages p WHERE p.lesson_id = l.id AND p.google_presentation_id = $2))
     ORDER BY updated_at DESC LIMIT 1`, [userId, deck]);
  let made;
  try {
    if (old) {
      if (await studentsIn(old.id)) return res.json({ id: old.id, busy: true });
      return res.json({ id: old.id, updated: await googleSlides.updateFromGoogle(email, old.id) });
    }
    ({ rows: [made] } = await query("INSERT INTO classpulse_lessons (teacher_id, title) VALUES ($1, 'Untitled Lesson') RETURNING id", [userId]));
    const { title, skipped } = await googleSlides.importPresentation(email, deck, made.id);
    await query('UPDATE classpulse_lessons SET title = COALESCE($2, title) WHERE id = $1', [made.id, title?.trim().slice(0, 200) || null]);
    res.status(201).json({ id: made.id, skipped });
  } catch (err) {
    if (made) await query('DELETE FROM classpulse_lessons WHERE id = $1', [made.id]);
    res.status(err.status || 502).json({ error: err.status ? err.message : `Google Slides didn’t answer as expected: ${err.message}` });
  }
});

// Newer pictures and new slides from the presentations this lesson came from.
router.post('/lessons/:lessonId/update-slides', ownGoogleFiles, async (req, res) => {
  const { lessonId } = req.params;
  if (!await ownsLesson(lessonId, req.user.userId, !ownClassesOnly(req))) return res.status(403).json({ error: 'Forbidden' });
  if (await studentsIn(lessonId)) return res.status(409).json({ error: 'Students are in this lesson right now. End it first, then update the slides.' });
  try {
    const result = await googleSlides.updateFromGoogle(req.user.email, lessonId);
    res.json({ ...result, pages: (await getLessonDetail(lessonId)).pages });
  } catch (err) {
    res.status(err.status || 502).json({ error: err.status ? err.message : `Google Slides didn’t answer as expected: ${err.message}` });
  }
});

router.put('/lessons/:lessonId', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { lessonId } = req.params;

  if (!await ownsLesson(lessonId, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const { title, description, subject, grade_level, class_id, estimated_minutes, tags, folder, status } = req.body;

  const { rows: [lesson] } = await query(
    `UPDATE classpulse_lessons SET
       title             = COALESCE($2, title),
       description       = COALESCE($3, description),
       subject           = COALESCE($4, subject),
       grade_level       = COALESCE($5, grade_level),
       class_id          = COALESCE($6, class_id),
       estimated_minutes = COALESCE($7, estimated_minutes),
       tags              = COALESCE($8, tags),
       folder            = CASE WHEN $9::text IS NULL THEN folder WHEN $9 = '' THEN NULL ELSE $9 END,
       status            = COALESCE($10, status),
       term_language     = COALESCE($11, term_language),
       meaning_language  = COALESCE($12, meaning_language)
     WHERE id = $1
     RETURNING *`,
    [lessonId, title || null, description || null, subject || null, grade_level || null,
     class_id || null, estimated_minutes || null, tags || null, folder || null, status || null,
     cards.language(req.body.term_language), cards.language(req.body.meaning_language)]
  );
  res.json(lesson);
});

// ---------------------------------------------------------------------------
// Lessons — Archive
// ---------------------------------------------------------------------------

router.put('/lessons/:lessonId/archive', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { lessonId } = req.params;

  if (!await ownsLesson(lessonId, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const { rows: [lesson] } = await query(
    `UPDATE classpulse_lessons SET status = 'archived' WHERE id = $1 RETURNING *`,
    [lessonId]
  );
  res.json(lesson);
});

// ---------------------------------------------------------------------------
// Lessons — Delete
// ---------------------------------------------------------------------------

router.delete('/lessons/:lessonId', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { lessonId } = req.params;

  if (!await ownsLesson(lessonId, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  await query(`DELETE FROM classpulse_lessons WHERE id = $1`, [lessonId]);
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Lessons — Duplicate
// ---------------------------------------------------------------------------

router.post('/lessons/:lessonId/duplicate', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { lessonId } = req.params;

  const original = await getLessonDetail(lessonId);
  if (!original) return res.status(404).json({ error: 'Lesson not found' });

  // Can duplicate own lessons or shared lessons
  if (!anyClass && original.teacher_id !== userId) {
    const { rows } = await query(
      `SELECT 1 FROM classpulse_lesson_shares
       WHERE lesson_id = $1 AND (shared_with = $2 OR shared_with IS NULL)`,
      [lessonId, userId]
    );
    if (!rows.length) return res.status(403).json({ error: 'Forbidden' });
  }

  const newLesson = await withTransaction(async client => {
    const { rows: [lesson] } = await client.query(
      `INSERT INTO classpulse_lessons
         (teacher_id, title, description, subject, grade_level, class_id, estimated_minutes, tags, folder, kind, term_language, meaning_language, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'draft')
       RETURNING *`,
      [userId, `${original.title} (copy)`, original.description, original.subject,
       original.grade_level, original.class_id, original.estimated_minutes,
       original.tags, original.folder, original.kind, original.term_language, original.meaning_language]
    );
    await client.query(
      `INSERT INTO classpulse_cards (lesson_id, position, term, meaning)
       SELECT $2, position, term, meaning FROM classpulse_cards WHERE lesson_id = $1`, [lessonId, lesson.id]);

    for (const page of original.pages) {
      const { rows: [newPage] } = await client.query(
        `INSERT INTO classpulse_pages
           (lesson_id, position, content_type, title, body, teacher_notes, student_instructions, image_url, google_presentation_id, google_slide_id, video, website, audio)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10, video, website, audio FROM classpulse_pages WHERE id = $11
         RETURNING id`,
        [lesson.id, page.position, page.content_type, page.title,
         page.body, page.teacher_notes, page.student_instructions,
         page.image_url && googleSlides.copyLessonImage(page.image_url, lesson.id),
         page.google_presentation_id, page.google_slide_id, page.id]
      );

      for (const q of page.questions) {
        const { rows: [newQ] } = await client.query(
          `INSERT INTO classpulse_questions (page_id, question_type, prompt, settings, position, points, at_seconds, tries, off_per_try, lowest_score, google_hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [newPage.id, q.question_type, q.prompt, q.settings, q.position, q.points, q.at_seconds, q.tries, q.off_per_try, q.lowest_score, q.google_hash]
        );

        for (const o of q.options) {
          await client.query(
            `INSERT INTO classpulse_question_options (question_id, text, is_correct, position)
             VALUES ($1,$2,$3,$4)`,
            [newQ.id, o.text, o.is_correct, o.position]
          );
        }
      }
    }

    return lesson;
  });

  res.status(201).json(await getLessonDetail(newLesson.id));
});

// ---------------------------------------------------------------------------
// Flashcards
// ---------------------------------------------------------------------------

// Every card of the set at once, in its order.
router.put('/lessons/:lessonId/cards', async (req, res) => {
  const { lessonId } = req.params;
  if (!await ownsLesson(lessonId, req.user.userId, !ownClassesOnly(req))) return res.status(403).json({ error: 'Forbidden' });
  const { rows: [set] } = await query("SELECT 1 FROM classpulse_lessons WHERE id = $1 AND kind = 'cards'", [lessonId]);
  if (!set) return res.status(404).json({ error: 'Flashcards not found' });
  res.json(await cards.saveCards(lessonId, req.body.cards));
});

// A new lesson with a multiple choice question for each card.
router.post('/lessons/:lessonId/quiz', async (req, res) => {
  const { lessonId } = req.params;
  if (!await mayOpenLesson(lessonId, req)) return res.status(403).json({ error: 'Forbidden' });
  const { rows: [lesson] } = await query("SELECT * FROM classpulse_lessons WHERE id = $1 AND kind = 'cards'", [lessonId]);
  if (!lesson) return res.status(404).json({ error: 'Flashcards not found' });
  const id = await cards.makeQuiz(lesson, req.user.userId);
  if (!id) return res.status(400).json({ error: 'A quiz needs at least two cards with different meanings.' });
  res.status(201).json({ id });
});

// Write examples, or practice the cards.
router.post('/sessions/:id/cards-step', async (req, res) => {
  const step = req.body.step === 'examples' ? 'examples' : 'practice';
  const { rows: [session] } = await query(
    `UPDATE classpulse_sessions s SET cards_step = $4 WHERE s.id = $1 AND s.status = 'active' AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2)) RETURNING s.id`,
    [req.params.id, req.user.userId, !ownClassesOnly(req), step]);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  events.emit('classpulse:cards_step', { sessionId: session.id, step });
  res.json({ step });
});

// Put a student's example on the card for everyone, without the name, or take it off.
router.post('/sessions/:id/examples/:exampleId', async (req, res) => {
  const { rows: [example] } = await query(
    `UPDATE classpulse_card_examples e SET shown = $4 FROM classpulse_sessions s
     WHERE e.id::text = $5 AND s.id = $1 AND e.session_id = s.id AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2)) RETURNING e.session_id`,
    [req.params.id, req.user.userId, !ownClassesOnly(req), req.body.shown === true, req.params.exampleId]);
  if (!example) return res.status(404).json({ error: 'Example not found' });
  events.emit('classpulse:cards_step', { sessionId: req.params.id });
  res.json({ shown: req.body.shown === true });
});

// ---------------------------------------------------------------------------
// Lessons — Share
// ---------------------------------------------------------------------------

router.post('/lessons/:lessonId/share', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { lessonId } = req.params;
  const { user_id: sharedWith = null } = req.body; // null = school-wide

  const { rows: policyRows } = await query(`SELECT value FROM settings WHERE key = 'classpulse_lesson_sharing'`);
  if ((policyRows[0]?.value || 'school_wide') === 'own_only') {
    return res.status(403).json({ error: 'Lesson sharing is disabled by your district administrator' });
  }

  if (!await ownsLesson(lessonId, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  await query(
    `INSERT INTO classpulse_lesson_shares (lesson_id, shared_by, shared_with)
     VALUES ($1,$2,$3)
     ON CONFLICT (lesson_id, shared_with) DO NOTHING`,
    [lessonId, userId, sharedWith]
  );
  res.status(201).json({ ok: true });
});

// GET /classpulse/lessons/:lessonId/shares — who this lesson is shared with
// (owner-only; drives the Share dialog)
router.get('/lessons/:lessonId/shares', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  if (!await ownsLesson(req.params.lessonId, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const { rows } = await query(
    `SELECT s.id, s.shared_with, s.created_at, u.full_name, u.email
     FROM classpulse_lesson_shares s
     LEFT JOIN users u ON u.id = s.shared_with
     WHERE s.lesson_id = $1
     ORDER BY s.created_at`,
    [req.params.lessonId]
  );
  res.json(rows);
});

// GET /classpulse/staff-directory?search= — minimal staff picker for the
// Share dialog. Deliberately teacher-accessible but limited to name/email of
// active staff (never students), capped at 20.
router.get('/staff-directory', async (req, res) => {
  const search = (req.query.search || '').trim();
  const { rows } = await query(
    `SELECT id, full_name, email FROM users
     WHERE role <> 'student'
       AND is_active = true
       AND id != $1
       AND ($2 = '' OR full_name ILIKE '%' || $2 || '%' OR email ILIKE '%' || $2 || '%')
     ORDER BY full_name
     LIMIT 20`,
    [req.user.userId, search]
  );
  res.json(rows);
});

// POST /classpulse/pages/:pageId/image — direct graphics/diagram upload onto
// a content page (same storage/serving as imported Google Slides images).
router.post('/pages/:pageId/image', pageImageUpload.single('file'), async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { rows: [page] } = await query(
    `SELECT p.id, p.lesson_id, p.image_url FROM classpulse_pages p WHERE p.id = $1`,
    [req.params.pageId]
  );
  if (!page) return res.status(404).json({ error: 'Page not found' });
  if (!await ownsLesson(page.lesson_id, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (!req.file?.buffer?.length) return res.status(400).json({ error: 'No file uploaded' });

  const buf = req.file.buffer;
  const ext = buf.subarray(0, 4).equals(PNG_SIG) ? 'png'
            : buf.subarray(0, 3).equals(JPEG_SIG) ? 'jpg'
            : null;
  if (!ext) return res.status(400).json({ error: 'Only PNG or JPEG images are supported' });

  const relPath = googleSlides.saveLessonImage(page.lesson_id, buf, ext);
  const { rows: [updated] } = await query(
    `UPDATE classpulse_pages SET image_url = $2 WHERE id = $1 RETURNING *`,
    [page.id, relPath]
  );
  res.status(201).json(updated);
});

// A slide with a video: the link of one, or how it is watched, or what its player
// found out ({ duration }).
const ownPage = async (req, res, next) => {
  const { rows: [page] } = await query('SELECT id, lesson_id, image_url, video FROM classpulse_pages WHERE id::text = $1', [req.params.pageId]);
  if (!page) return res.status(404).json({ error: 'Slide not found' });
  if (!await ownsLesson(page.lesson_id, req.user.userId, !ownClassesOnly(req))) return res.status(403).json({ error: 'Forbidden' });
  req.page = page;
  next();
};
async function saveVideo(req, res, next) {
  const { image_url: picture, id, video: old } = req.page;
  if (picture && !old) return res.status(409).json({ error: 'Remove the picture from this slide first' });
  const saved = { ...next, options: video.cleanOptions(next.options || old?.options, next) };
  await query('UPDATE classpulse_pages SET video = $2 WHERE id = $1', [id, saved]);
  res.json({ video: await video.forPlayer({ id, video: saved }) });
}

router.put('/pages/:pageId/video', ownPage, async (req, res) => {
  const { link, options, duration } = req.body;
  if (link === undefined) {
    if (!req.page.video) return res.status(404).json({ error: 'This slide has no video' });
    return saveVideo(req, res, { ...req.page.video, ...(options && { options }), ...(video.seconds(duration) && { duration: video.seconds(duration) }) });
  }
  const found = video.readLink(link);
  if (!found) return res.status(400).json({ error: 'Paste the link of a YouTube or Vimeo video' });
  if (found.kind === 'vimeo' && !(await video.allowed()).vimeo) return res.status(403).json({ error: 'Your school doesn’t allow Vimeo videos' });
  const checked = await video.lookUp(found);
  if (checked.error) return res.status(400).json({ error: checked.error });
  await saveVideo(req, res, checked);
});

const intoFolder = folder => multer.diskStorage({
  destination: folder,
  // Named here. Nothing of it comes from the upload.
  filename: (req, file, done) => {
    const name = `upload-${crypto.randomUUID()}.tmp`;
    req.uploadedTo = `${folder}/${name}`;
    done(null, name);
  },
});
// An upload that broke off leaves nothing behind
const dropUpload = (err, req, res, next) => {
  if (req.uploadedTo) fs.unlink(req.uploadedTo, () => {});
  next(err);
};
const videoUpload = multer({ storage: intoFolder(video.VIDEO_DIR) });
router.post('/pages/:pageId/video-file', ownPage, async (req, res, next) => {
  const { max_mb: most } = await video.allowed();
  if (!most) return res.status(403).json({ error: 'Your school has turned off uploading videos' });
  const size = Number(req.headers['content-length']) || 0;
  if (size > most * 1_048_576 + 10_000) return res.status(413).json({ error: `This video is too large. It can be ${most} MB at most.` });
  if (!await video.hasRoom(size)) return res.status(507).json({ error: 'The ClassGuard server is almost full. Ask whoever runs it for more room.' });
  videoUpload.single('file')(req, res, next);
}, async (req, res) => {
  const made = req.file ? await video.keepFile(req.uploadedTo, req.file.originalname) : { error: 'No file uploaded' };
  if (made.error) {
    if (req.file) fs.unlink(req.uploadedTo, () => {});
    return res.status(400).json({ error: made.error });
  }
  await saveVideo(req, res, made);
}, dropUpload);

router.delete('/pages/:pageId/video', ownPage, async (req, res) => {
  await query('UPDATE classpulse_pages SET video = NULL WHERE id = $1', [req.page.id]);
  await query('UPDATE classpulse_questions SET at_seconds = NULL WHERE page_id = $1', [req.page.id]);
  res.status(204).end();
});

// A website that a button on the slide opens: { url, label }, or null for none
router.put('/pages/:pageId/website', ownPage, async (req, res) => {
  const link = String(req.body.url || '').trim();
  let website = null;
  if (link) {
    const url = /^[a-z][a-z\d+.-]*:/i.test(link) ? link : `https://${link}`;
    if (!URL.canParse(url) || !['http:', 'https:'].includes(new URL(url).protocol) || !new URL(url).hostname.includes('.')) return res.status(400).json({ error: 'Paste the address of a website' });
    website = { url: new URL(url).href.slice(0, 2000), label: String(req.body.label || '').trim().slice(0, 60) };
  }
  await query('UPDATE classpulse_pages SET website = $2 WHERE id = $1', [req.page.id, website]);
  res.json({ website });
});

const soundUpload = multer({ storage: intoFolder(sounds.SOUND_DIR), limits: { fileSize: sounds.MAX_BYTES } });
router.post('/pages/:pageId/audio', ownPage, soundUpload.single('file'), async (req, res) => {
  const audio = req.file && await sounds.keep(req.uploadedTo, req.file.originalname);
  if (!audio) {
    if (req.file) fs.unlink(req.uploadedTo, () => {});
    return res.status(400).json({ error: 'Choose an MP3, M4A or WAV file' });
  }
  await query('UPDATE classpulse_pages SET audio = $2 WHERE id = $1', [req.page.id, audio]);
  res.status(201).json({ audio: sounds.forPage(audio) });
}, dropUpload);
router.delete('/pages/:pageId/audio', ownPage, async (req, res) => {
  await query('UPDATE classpulse_pages SET audio = NULL WHERE id = $1', [req.page.id]);
  res.status(204).end();
});

// --- Ready-made slides ---
router.get('/ready-slides', async (req, res) => res.json(await ready.list(req.user.userId)));

router.get('/ready-slides/:id/image', async (req, res) => {
  const slide = await ready.find(req.params.id);
  const file = slide?.picture ? ready.pictureFile(slide.picture) : slide?.image_url && googleSlides.resolveSlideImagePath(slide.image_url);
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'No picture' });
  res.sendFile(file, { headers: { 'Cache-Control': 'private, max-age=86400' } });
});

router.post('/lessons/:lessonId/ready-slides', async (req, res) => {
  const { lessonId } = req.params;
  if (!await ownsLesson(lessonId, req.user.userId, !ownClassesOnly(req))) return res.status(403).json({ error: 'Forbidden' });
  const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.map(String))].slice(0, 40) : [];
  const added = await withTransaction(client => ready.add(client, lessonId, ids));
  if (!added.length) return res.status(400).json({ error: 'Choose a slide' });
  res.status(201).json({ pages: (await getLessonDetail(lessonId)).pages.filter(p => added.includes(p.id)) });
});

// Save a slide for all staff
router.post('/pages/:pageId/ready-slide', requirePermission('ready_slides.edit'), ownPage, async (req, res) => {
  const { part } = req.body;
  if (!ready.PARTS.includes(part)) return res.status(400).json({ error: 'Choose a part of the lesson' });
  const page = (await getLessonDetail(req.page.lesson_id)).pages.find(p => p.id === req.page.id);
  if (page.video) return res.status(400).json({ error: 'A slide with a video can’t be a ready-made slide' });
  if (!page.title && !page.body && !page.image_url && !page.questions.length) return res.status(400).json({ error: 'This slide is empty' });
  await ready.save(page, { part, subjects: ready.SUBJECTS.filter(s => req.body.subjects?.includes?.(s)) }, req.user.userId);
  res.status(204).end();
});

router.delete('/ready-slides/:id', async (req, res) => {
  const { rows } = await query(
    'DELETE FROM classpulse_ready_slides WHERE id::text = $1 AND ((created_by = $2 AND $3) OR $4) RETURNING 1',
    [req.params.id, req.user.userId, can(req.user, 'ready_slides.edit'), can(req.user, 'ready_slides_all.delete')]);
  if (!rows.length) return res.status(404).json({ error: 'This slide can’t be removed by you' });
  res.status(204).end();
});

// Ask One Question: a lesson of one slide that isn't in the library
router.post('/quick-question', async (req, res) => {
  const { question_type: kind, prompt } = req.body;
  if (!Object.hasOwn(KINDS, kind)) return res.status(400).json({ error: 'Unknown question type' });
  if (!prompt?.trim?.()) return res.status(400).json({ error: 'Write your question first' });
  if (kind === 'draw' && !await drawingAllowed()) return res.status(403).json({ error: 'Drawing is turned off in ClassPulse Admin' });
  const options = cleanOptions(kind, req.body.options) || [];
  if (['multiple_choice', 'poll'].includes(kind) && options.length < 2) return res.status(400).json({ error: 'Write at least two choices' });
  const question = { question_type: kind, prompt: prompt.trim(), settings: cleanSettings(kind, req.body.settings), options };
  const id = await withTransaction(async (client) => {
    const { rows: [lesson] } = await client.query(
      "INSERT INTO classpulse_lessons (teacher_id, title, kind, quick) VALUES ($1, $2, 'slides', true) RETURNING id", [req.user.userId, prompt.trim().replace(/\s+/g, ' ').slice(0, 120)]);
    await ready.addPage(client, lesson.id, 1, { title: 'Quick Question', questions: [question] }, null);
    return lesson.id;
  });
  res.status(201).json({ id });
});

// DELETE /classpulse/pages/:pageId/image — remove the image from a page
router.delete('/pages/:pageId/image', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { rows: [page] } = await query(
    `SELECT p.id, p.lesson_id, p.image_url FROM classpulse_pages p WHERE p.id = $1`,
    [req.params.pageId]
  );
  if (!page) return res.status(404).json({ error: 'Page not found' });
  if (!await ownsLesson(page.lesson_id, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  await query(`UPDATE classpulse_pages SET image_url = NULL WHERE id = $1`, [page.id]);
  res.status(204).end();
});

router.delete('/lessons/:lessonId/share', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { lessonId } = req.params;
  const { user_id: sharedWith = null } = req.body;

  if (!await ownsLesson(lessonId, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  await query(
    `DELETE FROM classpulse_lesson_shares
     WHERE lesson_id = $1 AND (shared_with = $2 OR ($2::uuid IS NULL AND shared_with IS NULL))`,
    [lessonId, sharedWith]
  );
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Pages — Create
// ---------------------------------------------------------------------------

router.post('/lessons/:lessonId/pages', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { lessonId } = req.params;

  if (!await ownsLesson(lessonId, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const { content_type = 'content', title, body, teacher_notes, student_instructions } = req.body;

  // Append after the current last page
  const { rows: [{ max_pos }] } = await query(
    `SELECT COALESCE(MAX(position), 0) AS max_pos FROM classpulse_pages WHERE lesson_id = $1`,
    [lessonId]
  );

  const { rows: [page] } = await query(
    `INSERT INTO classpulse_pages
       (lesson_id, position, content_type, title, body, teacher_notes, student_instructions)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [lessonId, max_pos + 1, content_type, title || null, body || null,
     teacher_notes || null, student_instructions || null]
  );
  res.status(201).json({ ...page, questions: [] });
});

// ---------------------------------------------------------------------------
// Pages — Reorder  (MUST be registered before /:pageId to avoid shadowing)
// ---------------------------------------------------------------------------

const MAX_PAGES = 200;

router.put('/lessons/:lessonId/pages/reorder', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { lessonId } = req.params;

  if (!await ownsLesson(lessonId, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (!Array.isArray(req.body.order)) return res.status(400).json({ error: 'order must be an array' });

  // Cap to prevent unbounded loops
  const order = req.body.order.slice(0, MAX_PAGES);

  await withTransaction(async client => {
    // Phase 1: shift all affected pages to large temporary positions to avoid
    // UNIQUE(lesson_id, position) conflicts while swapping (e.g. page A=1→2
    // when page B is already at 2 would violate the constraint mid-update).
    await client.query(
      `UPDATE classpulse_pages SET position = position + 1000000
       WHERE lesson_id = $1 AND id = ANY($2::uuid[])`,
      [lessonId, order]
    );
    // Phase 2: assign final 1-based positions
    for (let i = 0; i < order.length; i++) {
      await client.query(
        `UPDATE classpulse_pages SET position = $1 WHERE id = $2 AND lesson_id = $3`,
        [i + 1, order[i], lessonId]
      );
    }
  });

  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Pages — Update
// ---------------------------------------------------------------------------

router.put('/lessons/:lessonId/pages/:pageId', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { lessonId, pageId } = req.params;

  if (!await ownsLesson(lessonId, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  // Only what was sent changes. An empty text clears it.
  const { content_type: contentType, title, body, teacher_notes: notes, student_instructions: instructions } = req.body;
  const { rows: [page] } = await query(
    `UPDATE classpulse_pages SET
       content_type         = COALESCE($3, content_type),
       title                = CASE WHEN $8  THEN $4 ELSE title END,
       body                 = CASE WHEN $9  THEN $5 ELSE body END,
       teacher_notes        = CASE WHEN $10 THEN $6 ELSE teacher_notes END,
       student_instructions = CASE WHEN $11 THEN $7 ELSE student_instructions END
     WHERE id = $1 AND lesson_id = $2
     RETURNING *`,
    [pageId, lessonId, contentType || null, title || null, body || null, notes || null, instructions || null,
     title !== undefined, body !== undefined, notes !== undefined, instructions !== undefined]
  );
  if (!page) return res.status(404).json({ error: 'Page not found' });
  res.json(page);
});

// ---------------------------------------------------------------------------
// Pages — Delete
// ---------------------------------------------------------------------------

router.delete('/lessons/:lessonId/pages/:pageId', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { lessonId, pageId } = req.params;

  if (!await ownsLesson(lessonId, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  await withTransaction(async client => {
    const { rows: [deleted] } = await client.query(
      `DELETE FROM classpulse_pages WHERE id = $1 AND lesson_id = $2 RETURNING position`,
      [pageId, lessonId]
    );
    if (!deleted) return;
    // Close the gap in positions
    await client.query(
      `UPDATE classpulse_pages SET position = position - 1
       WHERE lesson_id = $1 AND position > $2`,
      [lessonId, deleted.position]
    );
  });

  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Questions — Create
// ---------------------------------------------------------------------------

router.post('/pages/:pageId/questions', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { pageId } = req.params;

  // Verify the page's lesson is owned by the caller
  const { rows: [page] } = await query(
    `SELECT lesson_id, video FROM classpulse_pages WHERE id = $1`, [pageId]
  );
  if (!page) return res.status(404).json({ error: 'Page not found' });
  if (!await ownsLesson(page.lesson_id, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const { question_type, prompt } = req.body;
  if (!question_type) return res.status(400).json({ error: 'question_type is required' });
  if (!Object.hasOwn(KINDS, question_type)) return res.status(400).json({ error: 'Unknown question type' });
  if (!prompt?.trim()) return res.status(400).json({ error: 'prompt is required' });
  if (question_type === 'draw' && !await drawingAllowed()) return res.status(403).json({ error: 'Drawing is turned off in ClassPulse Admin' });
  if (page.video && question_type === 'drag') return res.status(400).json({ error: 'Markers can’t be put on a video' });
  const settings = cleanSettings(question_type, req.body.settings);
  const points = cleanPoints(question_type, req.body.points, settings);
  const { tries, off_per_try, lowest_score } = cleanTries(req.body, points);
  const options  = cleanOptions(question_type, req.body.options) || [];

  const { rows: [{ max_pos }] } = await query(
    `SELECT COALESCE(MAX(position), 0) AS max_pos FROM classpulse_questions WHERE page_id = $1`,
    [pageId]
  );

  const question = await withTransaction(async client => {
    const { rows: [q] } = await client.query(
      `INSERT INTO classpulse_questions AS q (page_id, question_type, prompt, settings, position, points, at_seconds, tries, off_per_try, lowest_score)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *, ${NUMBERS}`,
      [pageId, question_type, prompt.trim(), settings, max_pos + 1, points, page.video ? video.seconds(req.body.at_seconds ?? NaN) : null, tries, off_per_try, lowest_score]
    );

    const insertedOptions = [];
    for (let i = 0; i < options.length; i++) {
      const o = options[i];
      const { rows: [opt] } = await client.query(
        `INSERT INTO classpulse_question_options (question_id, text, is_correct, position)
         VALUES ($1,$2,$3,$4) RETURNING *`,
        [q.id, o.text, o.is_correct || false, i + 1]
      );
      insertedOptions.push(opt);
    }

    return { ...q, options: insertedOptions };
  });

  res.status(201).json(question);
});

// ---------------------------------------------------------------------------
// Questions — Update
// ---------------------------------------------------------------------------

router.put('/questions/:questionId', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { questionId } = req.params;

  const { rows: [q] } = await query(
    `SELECT q.*, p.lesson_id, p.video FROM classpulse_questions q
     JOIN classpulse_pages p ON p.id = q.page_id
     WHERE q.id = $1`,
    [questionId]
  );
  if (!q) return res.status(404).json({ error: 'Question not found' });
  if (!await ownsLesson(q.lesson_id, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const { prompt } = req.body;
  // Only what was sent changes
  const sent = name => (req.body[name] === undefined ? q[name] : req.body[name]);
  const kind = req.body.question_type || q.question_type;
  const changed = kind !== q.question_type;
  if (!Object.hasOwn(KINDS, kind)) return res.status(400).json({ error: 'Unknown question type' });
  if (q.video && kind === 'drag') return res.status(400).json({ error: 'Markers can’t be put on a video' });
  if (changed) {
    if (kind === 'draw' && !await drawingAllowed()) return res.status(403).json({ error: 'Drawing is turned off in ClassPulse Admin' });
    const { rows } = await query(`SELECT 1 FROM classpulse_responses WHERE question_id = $1 LIMIT 1`, [questionId]);
    if (rows.length) return res.status(409).json({ error: 'Students have already answered this question. Add another slide for the new one.' });
  }
  const settings = req.body.settings || changed ? cleanSettings(kind, req.body.settings) : null;
  const points = cleanPoints(kind, sent('points'), settings || q.settings);
  const { tries, off_per_try, lowest_score } = cleanTries({ tries: sent('tries'), off_per_try: sent('off_per_try'), lowest_score: sent('lowest_score') }, points);
  const options  = cleanOptions(kind, req.body.options) || (WITH_OPTIONS.includes(kind) ? null : []);

  await withTransaction(async client => {
    await client.query(
      `UPDATE classpulse_questions SET
         prompt        = COALESCE($2, prompt),
         settings      = COALESCE($3, settings),
         question_type = $4,
         points        = $5,
         at_seconds    = $6,
         tries         = $7,
         off_per_try   = $8,
         lowest_score  = $9
       WHERE id = $1`,
      [questionId, prompt?.trim() || null, settings, kind, points,
       q.video && sent('at_seconds') !== null ? video.seconds(sent('at_seconds')) : null, tries, off_per_try, lowest_score]
    );

    if (options !== null) {
      await saveOptions(client, questionId, options);
    }
  });

  const { rows: [updated] } = await query(`SELECT q.*, ${NUMBERS} FROM classpulse_questions q WHERE id = $1`, [questionId]);
  const { rows: updatedOptions } = await query(
    `SELECT * FROM classpulse_question_options WHERE question_id = $1 ORDER BY position`, [questionId]
  );
  res.json({ ...updated, options: updatedOptions });
});

// ---------------------------------------------------------------------------
// Questions — Delete
// ---------------------------------------------------------------------------

router.delete('/questions/:questionId', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { questionId } = req.params;

  const { rows: [q] } = await query(
    `SELECT q.*, p.lesson_id FROM classpulse_questions q
     JOIN classpulse_pages p ON p.id = q.page_id
     WHERE q.id = $1`,
    [questionId]
  );
  if (!q) return res.status(404).json({ error: 'Question not found' });
  if (!await ownsLesson(q.lesson_id, userId, anyClass)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  await query(`DELETE FROM classpulse_questions WHERE id = $1`, [questionId]);
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Admin-only: list all lessons district-wide
// ---------------------------------------------------------------------------

router.get('/admin/lessons', requirePermission('classpulse'), async (req, res) => {
  const { rows } = await query(
    `SELECT l.*, u.full_name AS teacher_name,
            COUNT(DISTINCT p.id)::int AS page_count
     FROM classpulse_lessons l
     JOIN users u ON u.id = l.teacher_id
     LEFT JOIN classpulse_pages p ON p.lesson_id = l.id
     WHERE NOT l.quick
     GROUP BY l.id, u.full_name
     ORDER BY l.updated_at DESC`
  );
  res.json(rows);
});

// ---------------------------------------------------------------------------
// Sessions — Start
// ---------------------------------------------------------------------------

router.post('/sessions/start', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { lesson_id } = req.body;
  const practice = req.body.practice === true;
  const class_id = practice ? null : req.body.class_id || null;

  if (!lesson_id) return res.status(400).json({ error: 'lesson_id is required' });
  const pace = run.readPace(req.body);
  if (pace.error) return res.status(400).json({ error: pace.error });

  // Verify the teacher owns this lesson (or has admin access)
  if (practice ? !await mayOpenLesson(lesson_id, req) : !await ownsLesson(lesson_id, userId, anyClass)) {
    return res.status(403).json({ error: 'You do not own this lesson' });
  }

  // Verify the teacher owns the class they are starting this session for
  if (class_id) {
    const { rows: [cls] } = await query(
      `SELECT 1 FROM classes WHERE id = $1 AND ($3 OR id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
      [class_id, userId, anyClass]
    );
    if (!cls) return res.status(403).json({ error: 'You do not own this class' });
  }

  // Get the first page of the lesson to set as current
  const { rows: [firstPage] } = await query(
    `SELECT id FROM classpulse_pages WHERE lesson_id = $1 ORDER BY position LIMIT 1`,
    [lesson_id]
  );

  const running = class_id ? await pulseClass.runningClass(class_id) : null;
  const access = await pulseClass.readAccess(userId, practice || pace.due_at ? {} : req.body, !!running);
  const joinCode = await generateUniqueJoinCode();
  // One lesson at a time in a class, apart from those that are open until a date
  if (class_id && !(pace.due_at && !running)) await pulseClass.endForClass(class_id, by(req));

  const { rows: [session] } = await query(
    `INSERT INTO classpulse_sessions
       (lesson_id, teacher_id, class_id, join_code, mode, classroom_lock_enabled, current_page_id, lesson_session_id, is_practice, websites, due_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING *`,
    [lesson_id, userId, class_id, joinCode, pace.mode, access.locked, firstPage?.id || null, running, practice,
      access.websites && JSON.stringify(access.websites), practice ? null : pace.due_at]
  );

  if (practice) await pulseClass.startPractice(session.id, userId);
  if (session.class_id) {
    // For sockets/index.js, which tells the teacher who left the lesson
    if (!session.due_at || session.lesson_session_id) await redis.set(pulseClass.classKey(session.class_id), session.id, 'EX', 28800);
    if (session.lesson_session_id) await pulseClass.tellClass(session.class_id);
  }
  // Students who come later are locked when they join
  if (access.locked) await pulseClass.lock(session, by(req));

  res.status(201).json(session);
});

// The next made-up student of a practice run answers the open slide.
router.post('/sessions/:id/practice-answer', async (req, res) => {
  const { rows: [session] } = await query(
    "SELECT s.id, s.mode, s.current_page_id, s.cards_step, s.lesson_id, l.kind FROM classpulse_sessions s JOIN classpulse_lessons l ON l.id = s.lesson_id WHERE s.id = $1 AND s.teacher_id = $2 AND s.is_practice AND s.status = 'active'",
    [req.params.id, req.user.userId]);
  if (!session) return res.status(404).json({ error: 'Practice run not found' });
  res.json({ left: await (session.kind === 'cards' ? cards.practiceStep(session) : pulseClass.practiceAnswer(session)) });
});

// Websites on the slides that would be blocked for the teacher's students.
router.get('/lessons/:id/blocked-sites', async (req, res) => {
  if (!await mayOpenLesson(req.params.id, req)) return res.status(404).json({ error: 'Lesson not found' });
  res.json(await pulseClass.blockedSites(req.params.id, req.user.userId));
});

// Opens the lesson again on the devices of students who aren't there. { student_id }
// does it for one, also when they have it open behind another tab.
router.post('/sessions/:id/open-again', async (req, res) => {
  const { rows: [session] } = await query(
    `SELECT s.id, s.class_id, s.lesson_session_id FROM classpulse_sessions s
     WHERE s.id = $1 AND s.status = 'active' AND s.lesson_session_id IS NOT NULL AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
    [req.params.id, req.user.userId, !ownClassesOnly(req)]);
  const open = session && await pulseClass.openIn(session.lesson_session_id);
  if (!open) return res.status(409).json({ error: 'This lesson isn’t running in a class' });
  const { rows: there } = await query(
    "SELECT student_id FROM classpulse_session_students WHERE session_id = $1 AND last_seen_at > now() - INTERVAL '90 seconds'", [session.id]);
  const { students: live } = await snapshot(session.class_id);
  let students = 0;
  const one = req.body?.student_id;
  for (const id of Object.keys(live).filter(i => live[i].online && (one ? i === one : !there.some(t => t.student_id === i)))) {
    // Not in the Penalty Box, in a locked test or in another class
    if (!(await resolvePolicy(id)).lessonOpenUrls?.includes(open.url)) continue;
    events.emit('teacher:open_tab_request', { studentId: id, url: open.url });
    students += 1;
  }
  res.json({ students });
});

// ---------------------------------------------------------------------------
// Sessions — Get / Dashboard / Navigation
// ---------------------------------------------------------------------------

// List the caller's own sessions (newest first) — this is how a teacher gets
// back to a live session after closing the tab, and how they reach stored
// results after a session ends. People who can see every class see all.
router.get('/sessions', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const limit  = Math.min(parseInt(req.query.limit) || 20, 100);
  const offset = Math.max(parseInt(req.query.offset) || 0, 0);

  const { rows } = await query(
    `SELECT s.id, s.join_code, s.mode, s.due_at, s.status, s.started_at, s.ended_at, s.class_id,
            COALESCE(s.taught->>'title', l.title) AS lesson_title, l.kind, l.quick, ${CLASS} AS class_name, s.archived_at,
            (SELECT COUNT(*)::int FROM classpulse_session_students
             WHERE session_id = s.id) AS student_count,
            (SELECT COUNT(*)::int FROM classpulse_responses
             WHERE session_id = s.id)
            + (SELECT COUNT(*)::int FROM classpulse_card_progress WHERE session_id = s.id) AS response_count
     FROM classpulse_sessions s
     LEFT JOIN classpulse_lessons l ON l.id = s.lesson_id
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE NOT s.is_practice AND (s.archived_at IS NOT NULL) = $6 AND ($7 = '' OR concat_ws(' ', COALESCE(s.taught->>'title', l.title), ${CLASS}) ILIKE '%' || $7 || '%')
       AND (s.teacher_id = $1 OR $2 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $1))
       AND ($5::uuid IS NULL OR s.class_id = $5)
     ORDER BY s.started_at DESC
     LIMIT $3 OFFSET $4`,
    [userId, anyClass, limit, offset, req.query.class_id || null, req.query.archived === 'true', String(req.query.search || '').trim().slice(0, 100).replace(/[\\%_]/g, '\\$&')]
  );
  res.json(rows);
});

// Out of the way, and back. Results and scores stay.
router.put('/sessions/:id/archive', async (req, res) => {
  const { rows } = await query(
    `UPDATE classpulse_sessions s SET archived_at = CASE WHEN $4 THEN now() END
     WHERE s.id::text = $1 AND s.status = 'ended' AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2)) RETURNING 1`,
    [req.params.id, req.user.userId, !ownClassesOnly(req), req.body.archived !== false]);
  if (!rows.length) return res.status(404).json({ error: 'Only a lesson that is over can be archived' });
  res.status(204).end();
});

router.get('/sessions/:id', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { id } = req.params;

  const { rows: [session] } = await query(
    `SELECT to_jsonb(s) - 'taught' AS session, l.title AS lesson_title, c.name AS class_name,
            (SELECT COUNT(*)::int FROM classpulse_session_students
             WHERE session_id = s.id AND status = 'active') AS student_count
     FROM classpulse_sessions s
     LEFT JOIN classpulse_lessons l ON l.id = s.lesson_id
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE s.id = $1 AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
    [id, userId, anyClass]
  );
  if (!session) return res.status(404).json({ error: 'Session not found' });
  const { session: own, ...names } = session;
  res.json({ ...own, ...names });
});

router.get('/sessions/:id/dashboard', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { id: sessionId } = req.params;

  const { rows: [session] } = await query(
    `SELECT s.*, l.title AS lesson_title, l.kind, c.name AS class_name
     FROM classpulse_sessions s
     LEFT JOIN classpulse_lessons l ON l.id = s.lesson_id
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE s.id = $1 AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
    [sessionId, userId, anyClass]
  );
  if (!session) return res.status(404).json({ error: 'Session not found' });

  const [{ rows: students }, { rows: pages }] = await Promise.all([
    query(
      `SELECT COALESCE(ss.student_id, ss.practice_id) AS student_id, ss.joined_at, ss.last_seen_at, ss.status, ss.current_page_id,
              COALESCE(ss.practice_name, u.full_name) AS full_name, u.email
       FROM classpulse_session_students ss
       LEFT JOIN users u ON u.id = ss.student_id
       WHERE ss.session_id = $1
       ORDER BY 6`,
      [sessionId]
    ),
    query(
      `SELECT p.id, p.position, p.title, p.content_type, p.body, p.teacher_notes, p.image_url, p.video, p.website, p.audio,
              COUNT(DISTINCT q.id)::int AS question_count
       FROM classpulse_pages p
       LEFT JOIN classpulse_questions q ON q.page_id = p.id
       WHERE p.lesson_id = $1
       GROUP BY p.id ORDER BY p.position`,
      [session.lesson_id]
    ),
  ]);

  // Aggregate responses for the current page's questions
  let questionAggregates = [];
  if (session.current_page_id) {
    const { rows: questions } = await query(
      `SELECT id FROM classpulse_questions WHERE page_id = $1 ORDER BY at_seconds NULLS LAST, position`,
      [session.current_page_id]
    );
    questionAggregates = await Promise.all(
      questions.map(q => aggregateResponses(sessionId, q.id))
    );
  }

  // Pulse score — read focus data from Redis
  const focusRaw = await redis.hgetall(`classpulse:session:${sessionId}:offtask`).catch(() => null);
  const focusData = {};
  if (focusRaw) {
    for (const [sid, ts] of Object.entries(focusRaw)) {
      focusData[sid] = parseInt(ts, 10);
    }
  }
  const pulseScore = await calcPulseScore(sessionId, focusData);

  const openVideo = pages.find(p => p.id === session.current_page_id && p.video);
  res.json({
    session,
    students,
    ...(openVideo && { video: await video.forPlayer(openVideo), video_run: await video.runOf(sessionId, openVideo.id) }),
    ...(session.class_id && session.status === 'active' ? await pulseClass.whereabouts(session) : { absent: [], elsewhere: {} }),
    pages: pages.map(p => ({ ...p, audio: sounds.forPage(p.audio), video: p.video ? { kind: p.video.kind } : null })),
    ink: session.current_page_id ? await inkOn(sessionId, session.current_page_id) : null,
    ...(session.kind === 'cards' && { cards: await cards.forTeacher(session) }),
    questionAggregates,
    run: session.current_page_id ? await run.runOf(sessionId, session.current_page_id) : null,
    checks: await run.checks(sessionId),
    ...(session.mode === 'student_paced' && session.kind !== 'cards' && { progress: await run.progress(session) }),
    pulseScore,
  });
});

// Opens a slide for everyone, or only on the teacher's page and the class screen
// while students go at their own pace.
async function openPage(session, pageId) {
  await query('UPDATE classpulse_sessions SET current_page_id = $1, shown_response_id = NULL WHERE id = $2', [pageId, session.id]);
  await query('UPDATE classpulse_video_runs SET playing = false WHERE session_id = $1', [session.id]);
  const page = await studentPage(pageId, session);
  events.emit('classpulse:page_changed', { sessionId: session.id, page, ownPace: session.mode === 'student_paced' });
  return page;
}

// A session that runs, for who may run it
const running = async (req, res, next) => {
  const { rows: [session] } = await query(
    `SELECT s.* FROM classpulse_sessions s
     WHERE s.id::text = $1 AND s.status = 'active' AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
    [req.params.id, req.user.userId, !ownClassesOnly(req)]);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  req.pulse = session;
  next();
};

// A video that the class watches together: what the teacher presses, and what the
// class screen says back
router.post('/sessions/:id/video', running, async (req, res) => {
  const { error } = await video.control(req.pulse, req.body);
  if (error) return res.status(409).json({ error });
  res.json(await video.runOf(req.pulse.id, req.body.page_id));
});

// The timer of a slide, closing its answers, and showing what is right
router.post('/sessions/:id/slide-run', running, async (req, res) => {
  if (!await run.control(req.pulse, req.body.page_id, req.body)) return res.status(400).json({ error: 'Slide not found' });
  res.json(await run.runOf(req.pulse.id, req.body.page_id));
});

router.post('/sessions/:id/pick', running, async (req, res) => {
  const picked = await run.pick(req.pulse);
  if (!picked) return res.status(409).json({ error: 'No students are in the lesson right now' });
  res.json(picked);
});

router.post('/sessions/:id/clear-checks', running, async (req, res) => {
  await run.clearChecks(req.pulse.id);
  res.status(204).end();
});

router.post('/sessions/:id/pace', running, async (req, res) => {
  const pace = run.readPace(req.body);
  if (!pace.error && pace.due_at && req.pulse.is_practice) pace.error = 'A practice run can’t stay open';
  if (pace.error) return res.status(400).json({ error: pace.error });
  await run.setPace(req.pulse, pace, { staffId: req.user.userId, adminId: req.user.impersonatedBy?.id });
  if (pace.mode === 'teacher_paced' && req.pulse.mode !== pace.mode && req.pulse.current_page_id) await openPage({ ...req.pulse, ...pace }, req.pulse.current_page_id);
  res.json(pace);
});

// One answer on the class screen, without the name. Without response_id: none.
router.post('/sessions/:id/show-answer', running, async (req, res) => {
  const { response_id: id = null } = req.body;
  const { rows: [answer] } = id ? await query('SELECT id FROM classpulse_responses WHERE id::text = $1 AND session_id = $2', [String(id), req.pulse.id]) : { rows: [] };
  if (id && !answer) return res.status(404).json({ error: 'Answer not found' });
  await query('UPDATE classpulse_sessions SET shown_response_id = $2 WHERE id = $1', [req.pulse.id, answer?.id || null]);
  events.emit('classpulse:answers_changed', { sessionId: req.pulse.id });
  res.json({ shown_response_id: answer?.id || null });
});

// Navigate to next page (teacher-paced)
router.post('/sessions/:id/next', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { id: sessionId } = req.params;

  const { rows: [session] } = await query(
    `SELECT s.*, p.position AS current_position
     FROM classpulse_sessions s
     LEFT JOIN classpulse_pages p ON p.id = s.current_page_id
     WHERE s.id = $1 AND s.status = 'active' AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
    [sessionId, userId, anyClass]
  );
  if (!session) return res.status(404).json({ error: 'Session not found' });

  const { rows: [nextPage] } = await query(
    `SELECT id, position FROM classpulse_pages
     WHERE lesson_id = $1 AND position > $2
     ORDER BY position LIMIT 1`,
    [session.lesson_id, session.current_position || 0]
  );

  if (!nextPage) return res.json({ at_end: true, current_page_id: session.current_page_id });

  const pageDetail = await openPage(session, nextPage.id);

  res.json({ current_page_id: nextPage.id, page: pageDetail });
});

// Navigate to previous page
router.post('/sessions/:id/previous', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { id: sessionId } = req.params;

  const { rows: [session] } = await query(
    `SELECT s.*, p.position AS current_position
     FROM classpulse_sessions s
     LEFT JOIN classpulse_pages p ON p.id = s.current_page_id
     WHERE s.id = $1 AND s.status = 'active' AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
    [sessionId, userId, anyClass]
  );
  if (!session) return res.status(404).json({ error: 'Session not found' });

  const { rows: [prevPage] } = await query(
    `SELECT id, position FROM classpulse_pages
     WHERE lesson_id = $1 AND position < $2
     ORDER BY position DESC LIMIT 1`,
    [session.lesson_id, session.current_position || 1]
  );

  if (!prevPage) return res.json({ at_start: true, current_page_id: session.current_page_id });

  const pageDetail = await openPage(session, prevPage.id);

  res.json({ current_page_id: prevPage.id, page: pageDetail });
});

// Jump to a specific page
router.post('/sessions/:id/goto', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { id: sessionId } = req.params;
  const { page_id } = req.body;

  if (!page_id) return res.status(400).json({ error: 'page_id is required' });

  const { rows: [session] } = await query(
    `SELECT s.* FROM classpulse_sessions s
     WHERE s.id = $1 AND s.status = 'active' AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
    [sessionId, userId, anyClass]
  );
  if (!session) return res.status(404).json({ error: 'Session not found' });

  // Verify the page belongs to this lesson
  const { rows: [page] } = await query(
    `SELECT id FROM classpulse_pages WHERE id = $1 AND lesson_id = $2`,
    [page_id, session.lesson_id]
  );
  if (!page) return res.status(400).json({ error: 'Page not found in this lesson' });

  const pageDetail = await openPage(session, page_id);

  res.json({ current_page_id: page_id, page: pageDetail });
});

// End session
router.post('/sessions/:id/end', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { id: sessionId } = req.params;
  const { teacher_comments } = req.body;

  const { rows: [session] } = await query(
    `UPDATE classpulse_sessions
     SET status = 'ended', ended_at = now(),
         teacher_comments = COALESCE($3, teacher_comments)
     WHERE id = $1 AND status = 'active' AND (teacher_id = $2 OR $4 OR class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))
     RETURNING *`,
    [sessionId, userId, teacher_comments || null, anyClass]
  );
  if (!session) return res.status(404).json({ error: 'Active session not found' });

  await pulseClass.afterEnd(session, by(req));
  res.json(session);
});

// Session report
router.get('/sessions/:id/report', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { id: sessionId } = req.params;

  const { rows: [session] } = await query(
    `SELECT 1 FROM classpulse_sessions WHERE id = $1 AND (teacher_id = $2 OR $3 OR class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
    [sessionId, userId, anyClass]
  );
  if (!session) return res.status(404).json({ error: 'Session not found' });

  const report = await buildSessionReport(sessionId);
  res.json(report);
});

// ---------------------------------------------------------------------------
// Sessions — Classroom Lock Integration
// ---------------------------------------------------------------------------

// What students can do besides the lesson: { access, filter_id? or websites? }.
router.put('/sessions/:id/access', async (req, res) => {
  const { rows: [session] } = await query(
    `SELECT * FROM classpulse_sessions
     WHERE id = $1 AND status = 'active' AND NOT is_practice AND due_at IS NULL AND (teacher_id = $2 OR $3 OR class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
    [req.params.id, req.user.userId, !ownClassesOnly(req)]);
  if (!session) return res.status(404).json({ error: 'Active session not found' });
  await pulseClass.setAccess(session, await pulseClass.readAccess(req.user.userId, req.body || {}, !!session.lesson_session_id), by(req));
  res.json({ ok: true });
});
router.get('/last-access', async (req, res) => res.json(await pulseClass.lastAccess(req.user.userId)));

// The teacher writes on the slide. Students and the class screen see it right away.
router.put('/sessions/:id/ink', async (req, res) => {
  const { page_id: pageId, version, keep, items } = req.body;
  const { rows: [session] } = await query(
    `SELECT 1 FROM classpulse_sessions s JOIN classpulse_pages p ON p.lesson_id = s.lesson_id AND p.id::text = $4
     WHERE s.id = $1 AND s.status = 'active' AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
    [req.params.id, req.user.userId, !ownClassesOnly(req), String(pageId)]
  );
  if (!session) return res.status(404).json({ error: 'Session or slide not found' });

  const result = await withTransaction(async client => {
    await client.query(`INSERT INTO classpulse_ink (session_id, page_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [req.params.id, pageId]);
    const { rows: [now] } = await client.query(`SELECT version, items FROM classpulse_ink WHERE session_id = $1 AND page_id = $2 FOR UPDATE`, [req.params.id, pageId]);
    // Someone else wrote too, such as a co-teacher, or the same teacher on another device
    if (now.version !== version) return { status: 409, body: { error: 'The slide changed', ink: now } };
    const next = addInk(now.items, keep, items);
    if (!next) return { status: 400, body: { error: 'The slide is full. Clear it to write more.' } };
    await client.query(`UPDATE classpulse_ink SET items = $3, version = version + 1 WHERE session_id = $1 AND page_id = $2`,
      [req.params.id, pageId, JSON.stringify(next.items)]);
    return { status: 200, body: { version: version + 1 }, added: next.added };
  });
  if (result.added) events.emit('classpulse:ink', { sessionId: req.params.id, pageId, version: version + 1, keep, items: result.added });
  res.status(result.status).json(result.body);
});

// For one question: show its drawings on the class screen or take them off again
// (show), and show its answers side by side or on one slide (flipped: the other way
// than usual).
router.post('/sessions/:id/board', async (req, res) => {
  const { question_id: questionId, show, flipped } = req.body;
  const [column, on] = typeof flipped === 'boolean' ? ['flipped_question_ids', flipped] : ['board_question_ids', show === true];
  const { rows: [session] } = await query(
    `UPDATE classpulse_sessions s SET ${column} =
       CASE WHEN $4 THEN array_append(array_remove(${column}, q.id), q.id) ELSE array_remove(${column}, q.id) END
     FROM classpulse_questions q JOIN classpulse_pages p ON p.id = q.page_id
     WHERE s.id = $1 AND q.id = $5 AND p.lesson_id = s.lesson_id AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))
     RETURNING s.board_question_ids, s.flipped_question_ids`,
    [req.params.id, req.user.userId, !ownClassesOnly(req), on, questionId]
  );
  if (!session) return res.status(404).json({ error: 'Session or question not found' });
  events.emit('classpulse:answers_changed', { sessionId: req.params.id });
  res.json(session);
});

// ---------------------------------------------------------------------------
// Response Moderation
// ---------------------------------------------------------------------------

router.post('/responses/:responseId/flag', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { responseId } = req.params;
  const { reason } = req.body;

  // Verify teacher owns the session this response belongs to
  const { rows: [resp] } = await query(
    `SELECT r.id, r.session_id FROM classpulse_responses r
     JOIN classpulse_sessions s ON s.id = r.session_id
     WHERE r.id = $1 AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
    [responseId, userId, anyClass]
  );
  if (!resp) return res.status(404).json({ error: 'Response not found' });

  await withTransaction(async client => {
    await client.query(
      `UPDATE classpulse_responses SET is_flagged = true WHERE id = $1`, [responseId]
    );
    await client.query(
      `INSERT INTO classpulse_flags (response_id, teacher_id, reason) VALUES ($1,$2,$3)`,
      [responseId, userId, reason || null]
    );
  });
  events.emit('classpulse:answers_changed', { sessionId: resp.session_id });

  res.json({ ok: true });
});

router.delete('/responses/:responseId/flag', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { responseId } = req.params;

  const { rows: [resp] } = await query(
    `SELECT r.id, r.session_id FROM classpulse_responses r
     JOIN classpulse_sessions s ON s.id = r.session_id
     WHERE r.id = $1 AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
    [responseId, userId, anyClass]
  );
  if (!resp) return res.status(404).json({ error: 'Response not found' });

  await query(`UPDATE classpulse_responses SET is_flagged = false WHERE id = $1`, [responseId]);
  await query(`DELETE FROM classpulse_flags WHERE response_id = $1`, [responseId]);
  events.emit('classpulse:answers_changed', { sessionId: resp.session_id });

  res.status(204).end();
});

router.post('/responses/:responseId/hide', async (req, res) => {
  const { userId } = req.user;
  const anyClass = !ownClassesOnly(req);
  const { responseId } = req.params;

  const { rows: [resp] } = await query(
    `SELECT r.id, r.is_hidden, r.session_id FROM classpulse_responses r
     JOIN classpulse_sessions s ON s.id = r.session_id
     WHERE r.id = $1 AND (s.teacher_id = $2 OR $3 OR s.class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
    [responseId, userId, anyClass]
  );
  if (!resp) return res.status(404).json({ error: 'Response not found' });

  await query(
    `UPDATE classpulse_responses SET is_hidden = NOT is_hidden WHERE id = $1`,
    [responseId]
  );
  events.emit('classpulse:answers_changed', { sessionId: resp.session_id });
  res.json({ is_hidden: !resp.is_hidden });
});

router.use(answerError);

module.exports = router;
