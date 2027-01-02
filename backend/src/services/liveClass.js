// The live class page: where each student is now, who is off task or needs help,
// a filter for some of the students, and letting a blocked site through.
const redis = require('../redis');
const events = require('../events');
const { query } = require('../db');
const { normalizeSite } = require('./siteSuggest');
const { getCategoryForDomain } = require('./categoryLookup');
const { resolvePolicy, invalidatePoliciesForClass, blockedBySchool } = require('./policyResolver');
const dryRun = require('./dryRun');
const { lessonFields, fail } = require('./teacherFilters');
const macControl = require('./macControl');

const KEEP_S    = 12 * 60 * 60;
const ONLINE_MS = 2 * 60_000; // Chrome checks in every 30 seconds
const MAX_SITES = 200;
const keyOf = studentId => `classguard:live:${studentId}`;

// A page in one of these counts as off task, unless the class allows the site.
const OFF_TASK = new Set(['dating', 'entertainment', 'forums', 'gambling', 'gaming', 'images_memes', 'music_sound',
  'shopping', 'social_media', 'sports', 'streaming', 'unblocked_games']);

const isUnder = (host, list) => (list || []).some(d => host === d || host.endsWith(`.${d}`));
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; } };

// --- Where students are ------------------------------------------------------------
// Kept in Redis, so a page opened or reloaded later shows it too. Returns since
// when the student is off task, or null.
async function saw({ studentId, url, title, ts, event, action, block_reason: reason }) {
  const key = keyOf(studentId);
  if (event === 'closed') return Number(await redis.hget(key, 'off')) || null;
  const host = hostOf(url);
  const off = action !== 'blocked' && !!host && OFF_TASK.has(await getCategoryForDomain(host).catch(() => null));
  const steps = redis.multi().hset(key, 'now', JSON.stringify({ url, title, ts, action, block_reason: reason }), 'seen', ts).expire(key, KEEP_S);
  if (off) steps.hsetnx(key, 'off', ts); else steps.hdel(key, 'off');
  await steps.exec();
  return off ? Number(await redis.hget(key, 'off')) : null;
}
const online = studentId => redis.multi().hset(keyOf(studentId), 'seen', Date.now()).expire(keyOf(studentId), KEEP_S).exec();
const raiseHand = (studentId, ts) => redis.multi().hset(keyOf(studentId), 'hand', ts).expire(keyOf(studentId), KEEP_S).exec();
const lowerHand = studentId => redis.hdel(keyOf(studentId), 'hand');

async function activeLesson(classId) {
  const { rows: [lesson] } = await query('SELECT * FROM lesson_sessions WHERE class_id = $1 AND is_active LIMIT 1', [classId]);
  return lesson || null;
}
async function runningLesson(classId) {
  const lesson = await activeLesson(classId);
  if (!lesson) throw fail(409, 'This class is not in session');
  return lesson;
}

async function snapshot(classId) {
  const lesson = await activeLesson(classId);
  const since = lesson ? new Date(lesson.started_at).getTime() : 0;
  const [{ rows: members }, { rows: own }, { rows: requests }] = await Promise.all([
    query('SELECT student_id AS id FROM class_members WHERE class_id = $1', [classId]),
    query('SELECT * FROM lesson_student_filters WHERE lesson_id = $1', [lesson?.id || null]),
    query(
      `SELECT r.id, r.domain, r.status, r.review_note, r.for_student_id, r.requested_at, r.reviewed_at, u.full_name AS asked_by
       FROM unblock_requests r LEFT JOIN users u ON u.id = r.student_id
       WHERE r.class_id = $1 AND r.kind = 'site' AND r.requested_at > NOW() - INTERVAL '12 hours' ORDER BY r.requested_at DESC`, [classId]),
  ]);
  const students = {};
  if (members.length) {
    const steps = redis.pipeline();
    for (const { id } of members) steps.hgetall(keyOf(id));
    const found = await steps.exec();
    members.forEach(({ id }, i) => {
      const live = found[i][1] || {};
      const now = live.now ? JSON.parse(live.now) : null;
      const inChrome = Date.now() - Number(live.seen || 0) < ONLINE_MS;
      // At a Mac or a PC without Chrome open. What Chrome said last is over then.
      const inApp = !inChrome && macControl.isConnected(id);
      const off = (!inApp && Number(live.off)) || null;
      students[id] = {
        online: inChrome || inApp, seen_at: inApp ? Date.now() : Number(live.seen) || null,
        page: inApp ? null : now, off_task_since: off && Math.max(off, since), hand_at: Number(live.hand) >= since ? Number(live.hand) || null : null,
      };
    });
  }
  for (const { student_id: id, lesson_id: _, ...filter } of own) if (students[id]) students[id].filter = filter;
  return { students, requests };
}

// --- Filters during class -----------------------------------------------------------
async function changed(classId) {
  for (const studentId of await invalidatePoliciesForClass(classId)) events.emit('policy:updated', { studentId });
}

const COLUMNS = ['restriction_mode', 'allowed_domains', 'blocked_domains', 'blocked_categories', 'open_urls', 'max_tabs', 'filter_id', 'filter_name'];
const COLUMN_LIST = COLUMNS.join(', ');

// Another filter for some of the students, until the class ends. { reset: true }
// puts them back on the class's own. Blocked Mac apps stay as they are.
async function setStudentFilter(userId, classId, { student_ids: ids, reset, ...body }) {
  const lesson = await runningLesson(classId);
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string')) throw fail(400, 'Choose at least one student');
  if (reset) {
    await query('DELETE FROM lesson_student_filters WHERE lesson_id = $1 AND student_id::text = ANY($2)', [lesson.id, ids]);
  } else {
    if (!body.filter_id && !body.restriction_mode) throw fail(400, 'Choose a filter');
    const fields = await lessonFields(userId, body);
    const values = COLUMNS.map(c => (Array.isArray(fields[c]) ? JSON.stringify(fields[c]) : fields[c]));
    await query(
      `INSERT INTO lesson_student_filters (lesson_id, student_id, ${COLUMN_LIST})
       SELECT $1, student_id, ${COLUMNS.map((_, i) => `$${i + 4}`).join(', ')} FROM class_members WHERE class_id = $2 AND student_id::text = ANY($3)
       ON CONFLICT (lesson_id, student_id) DO UPDATE SET ${COLUMNS.map(c => `${c} = EXCLUDED.${c}`).join(', ')}`,
      [lesson.id, classId, ids, ...values]);
  }
  await changed(classId);
}

// One more site for a running class. In a class that blocks sites, the site is
// left out of what the class blocks.
async function addSite(lesson, host, { studentId = null } = {}) {
  const add = async (table, where, row) => {
    if (row.restriction_mode === 'monitor') return;
    const allowed = isUnder(host, row.allowed_domains) ? row.allowed_domains : [...row.allowed_domains, host];
    if (allowed.length > MAX_SITES) throw fail(400, `A class can have at most ${MAX_SITES} websites`);
    await query(`UPDATE ${table} SET allowed_domains = $3, blocked_domains = $4 WHERE ${where}`, [
      lesson.id, row.student_id || null, JSON.stringify(allowed), JSON.stringify(row.blocked_domains.filter(d => !isUnder(d, [host])))]);
  };
  if (studentId) {
    await query(
      `INSERT INTO lesson_student_filters (lesson_id, student_id, ${COLUMN_LIST})
       SELECT ls.id, cm.student_id, ${COLUMNS.map(c => `ls.${c}`).join(', ')} FROM lesson_sessions ls
       JOIN class_members cm ON cm.class_id = ls.class_id WHERE ls.id = $1 AND cm.student_id = $2
       ON CONFLICT DO NOTHING`, [lesson.id, studentId]);
  } else {
    await add('lesson_sessions', 'id = $1 AND $2::uuid IS NULL', lesson);
    // A ClassPulse lesson with its own list of websites
    await query(
      `UPDATE classpulse_sessions SET websites = jsonb_set(websites, '{allowed_domains}', websites->'allowed_domains' || to_jsonb($2::text))
       WHERE lesson_session_id = $1 AND status = 'active' AND websites IS NOT NULL AND NOT websites->'allowed_domains' ? $2`, [lesson.id, host]);
  }
  const { rows } = await query('SELECT * FROM lesson_student_filters WHERE lesson_id = $1 AND ($2::uuid IS NULL OR student_id = $2)', [lesson.id, studentId]);
  for (const row of rows) await add('lesson_student_filters', 'lesson_id = $1 AND student_id = $2', row);
}

// "Allow in Class": what the teacher's own filter stopped opens right away. The
// school's blocks stay, and the answer says so.
async function allowSite(classId, { site, student_id: studentId }) {
  const { host } = normalizeSite(site);
  if (!host) throw fail(400, 'Type a website, such as example.org');
  const lesson = await runningLesson(classId);
  const { rows: members } = await query('SELECT student_id AS id FROM class_members WHERE class_id = $1', [classId]);
  await addSite(lesson, host);
  await changed(classId);
  const id = members.find(m => m.id === studentId)?.id || members[0]?.id;
  let schoolBlocked = false;
  if (id && !(await dryRun.isOn(id))) {
    const policy = await resolvePolicy(id);
    schoolBlocked = policy.mode === 'lesson' ? policy.lessonSchoolBlocked.includes(host) : (await blockedBySchool([host], policy)).length > 0;
  }
  return { host, school_blocked: schoolBlocked };
}

// A request an administrator approved also opens in the class it was made for.
async function addApproved(request, host) {
  const lesson = request.class_id && await activeLesson(request.class_id);
  if (!lesson) return;
  await addSite(lesson, host, { studentId: request.for_student_id });
  await changed(request.class_id);
}

// --- Chat --------------------------------------------------------------------------
// Did the teacher turn student chat off in a class going on now, for this conversation?
async function chatIsOff(threadId, studentId) {
  const { rows } = await query(
    `SELECT 1 FROM lesson_sessions ls
     JOIN classes c ON c.id = ls.class_id AND NOT c.student_chat
     JOIN class_members cm ON cm.class_id = c.id AND cm.student_id = $2
     JOIN class_staff s ON s.class_id = c.id
     JOIN chat_thread_members t ON t.user_id = s.user_id AND t.thread_id = $1
     WHERE ls.is_active LIMIT 1`, [threadId, studentId]);
  return rows.length > 0;
}

// --- Timelines ---------------------------------------------------------------------
// Each student's sites during this class: { site, from, to, blocked }. A visit
// lasts until the next one, and the last one until the student was last seen.
async function timelines(classId) {
  const lesson = await activeLesson(classId);
  if (!lesson) return { from: null, students: {} };
  const { rows } = await query(
    `SELECT h.user_id AS id, h.url, h.action, h.visited_at FROM browser_history h
     WHERE h.lesson_session_id = $1 AND h.visited_at >= $2 AND h.user_id IN (SELECT student_id FROM class_members WHERE class_id = $3)
     ORDER BY h.visited_at LIMIT 20000`, [lesson.id, lesson.started_at, classId]);
  const students = {};
  for (const { id, url, action, visited_at: at } of rows) {
    const site = hostOf(url);
    if (!site) continue;
    const visits = students[id] ||= [], last = visits.at(-1), blocked = action === 'blocked', ms = new Date(at).getTime();
    if (last) last.to = ms;
    if (last && last.site === site && last.blocked === blocked) continue;
    visits.push({ site, blocked, from: ms, to: ms });
  }
  for (const [id, visits] of Object.entries(students)) {
    const last = visits.at(-1);
    last.to = Math.max(last.to, Number(await redis.hget(keyOf(id), 'seen')) || 0);
  }
  return { from: lesson.started_at, students };
}

module.exports = {
  OFF_TASK, saw, online, raiseHand, lowerHand, snapshot, setStudentFilter, allowSite, addApproved, chatIsOff, timelines,
};
