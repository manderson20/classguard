const { setTimeout: sleep } = require('node:timers/promises');
const jwt    = require('jsonwebtoken');
const config = require('../config');
const events = require('../events');
const { query } = require('../db');
const redis  = require('../redis');
const liveClass = require('../services/liveClass');
const { calcPulseScore } = require('../services/classpulse');
const { loadUser } = require('../middleware/auth');
const { setSignedIn, forget } = require('../services/policyResolver');
const { can } = require('../services/permissions');
const { teacherOwnsStudent } = require('../services/teacherRoster');
const places = require('../services/places');
const { includesNeverLocked } = require('../services/neverLocked');
const { recordScreenLock, wasUnlocked } = require('../services/screenLock');
const { missedLock, onLesson } = require('../services/classpulseClass');
const lockHistory = require('../services/lockHistory');
const { maySeeClass, seesInClass } = require('../services/classReach'); // the same as routes/classes.js
const { Allowance } = require('../services/fairUse');

// What one person's browsers may send. A class page joins one room per student
// at once, and a combined class can have more than 150.
const messages    = new Allowance({ burst: 600, perSecond: 20 });
const connections = new Allowance({ burst: 40, perSecond: 0.5 });
const MAX_IGNORED = 1000;

// Live notices only reach people who can open the page behind them, from whichever
// page they have open. Someone whose role is limited to some schools or OUs waits in
// the room's ':places' twin, and is asked about each student before they're told.
const NOTICES = {
  'safety:screenshots':   'screenshots.view',
  'safety:filter-bypass': 'safety_alerts.view',
  'unblock-requests':     'unblock_requests.edit',
  'penalty-requests':     'penalty_box_requests.edit',
  'ai-chats:student':     'ai_chats.view',
  'ai-chats:staff':       'ai_chats_staff.view',
};
const noticeRooms = (user) => Object.entries(NOTICES).flatMap(([room, permission]) =>
  (can(user, permission) ? [room] : places.limitsOf(user, permission) ? [`${room}:places`] : []));

// The same as routes/liveView.js.
const mayWatchStudent = async (user, studentId) => await places.reaches(user, studentId, 'live_view.view')
  || await seesInClass(user, studentId, 'live_view.view')
  || (can(user, 'class_screens.view') && await teacherOwnsStudent(user.userId, studentId));

const setupSockets = (io) => {
  // Authenticate every socket connection with the same JWT used by the REST API
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication required'));
    try {
      const claims = jwt.verify(token, config.jwt.secret);
      if (claims.role === 'student' && !connections.take(claims.userId)) return next(new Error('Too many connections'));
      socket.user = await loadUser(claims);
      if (!socket.user) return next(new Error('Account is no longer active'));
      // For the other servers of a cluster, which only see this much of it.
      if (claims.role !== 'student') socket.data = { claims };
      next();
    } catch {
      next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', (socket) => {
    const { userId, role } = socket.user;

    // Anyone signed in can send anything here, and an error nobody catches
    // stops the server for the whole school. So every event goes through this.
    let ignored = 0;
    const onlyLessons = !!socket.user.lessonSignIn; // from My Lesson on an iPad
    const on = (event, handler) => socket.on(event, async (...args) => {
      if (onlyLessons && event !== 'disconnect' && !event.startsWith('classpulse:')) return;
      if (event !== 'disconnect' && !messages.take(userId)) {
        ignored += 1;
        if (ignored === 1) console.warn(`[socket] ${userId} sends too much, so some of it is ignored`);
        // Reading them takes time too, so a browser that goes on is let go.
        if (ignored >= MAX_IGNORED) socket.disconnect(true);
        return;
      }
      try {
        await handler(...args);
      } catch (err) {
        console.warn(`[socket] ${event} from ${userId}: ${err.message}`);
      }
    });

    // A connection can stay open all day, so permissions are looked up again
    // for each room instead of trusting what was true when it connected.
    const currentUser = () => loadUser(socket.user).catch(() => null);

    // Every student joins their own private room so we can push policy updates.
    // My Lesson only hears when there is something to look at again.
    if (onlyLessons) socket.join([`my-lesson:${userId}`, `lesson-sign-in:${socket.user.lessonSignIn}`]);
    else socket.join(`student:${userId}`);

    // Every staff member joins this room, for notices such as an internet outage.
    if (role && role !== 'student') {
      socket.join('role:staff');
      socket.join(`account:${socket.user.impersonatedBy?.id || userId}`);
    } else if (!onlyLessons) {
      // In case the screen was unlocked while this device was offline.
      wasUnlocked(userId).then(async (yes) => {
        if (yes) return socket.emit('lock:release');
        // Or locked to a ClassPulse lesson that is still going on.
        const lock = await missedLock(userId);
        if (lock) socket.emit('lock:engage', lock);
      }).catch(() => {});
    }

    socket.join(noticeRooms(socket.user));

    // Infra/ops events (e.g. an HA node auto-promoting its database) are
    // meaningless noise to a teacher or building admin and only meant for
    // whoever can actually act on them.
    if (role === 'superadmin') {
      socket.join('role:superadmin');
    }

    // Teachers and admins join class rooms on demand (called by the dashboard)
    on('join:class', async (classId) => {
      if (await maySeeClass(await currentUser(), classId)) socket.join(`class:${classId}`);
    });

    on('leave:class', (classId) => {
      socket.leave(`class:${classId}`);
    });

    // Live View (routes/liveView.js) — the live_view permission covers any
    // student, but class_screens (teachers) IS scoped to rosters here, not just at
    // the HTTP /start route: unlike join:class, actually being in this
    // room lets a socket silently receive another viewer's frames for the
    // same student without ever calling /start themselves, so a teacher
    // must be verified to own the roster before they can even join.
    on('join:liveview', async (studentId) => {
      if (await mayWatchStudent(await currentUser(), studentId)) socket.join(`liveview:${studentId}`);
    });

    on('leave:liveview', (studentId) => {
      socket.leave(`liveview:${studentId}`);
    });

    // ClassPulse: teacher joins their session's live dashboard room
    on('classpulse:join_dashboard', async (sessionId) => {
      try {
        const user = await currentUser();
        if (!can(user, 'lessons.view')) return;
        const { rows: [session] } = await query(
          `SELECT 1 FROM classpulse_sessions WHERE id = $1 AND (teacher_id = $2 OR $3 OR class_id IN (SELECT class_id FROM class_staff WHERE user_id = $2))`,
          [sessionId, userId, can(user, 'classes.view') && !user.classPlaces['lessons.view']]
        );
        if (session) socket.join(`classpulse:dashboard:${sessionId}`);
      } catch {}
    });

    on('classpulse:leave_dashboard', (sessionId) => {
      socket.leave(`classpulse:dashboard:${sessionId}`);
    });

    // ClassPulse: student joins an active session room after calling POST /join/:code
    on('classpulse:join_session', async (sessionId) => {
      try {
        const { rows: [ss] } = await query(
          `SELECT 1 FROM classpulse_session_students WHERE session_id = $1 AND student_id = $2`,
          [sessionId, userId]
        );
        if (!ss) return;
        socket.join(`classpulse:session:${sessionId}`);
        await query(
          `UPDATE classpulse_session_students SET last_seen_at = now(), status = 'active'
           WHERE session_id = $1 AND student_id = $2`,
          [sessionId, userId]
        );
      } catch {}
    });

    // ClassPulse: periodic heartbeat from student tab
    on('classpulse:heartbeat', async ({ sessionId } = {}) => {
      if (!sessionId) return;
      try {
        await query(
          `UPDATE classpulse_session_students SET last_seen_at = now(), status = 'active'
           WHERE session_id = $1 AND student_id = $2`,
          [sessionId, userId]
        );
      } catch {}
    });

    // ClassPulse: student raises a help request — forwarded to teacher dashboard only
    on('classpulse:help_request', async ({ sessionId, message } = {}) => {
      if (!sessionId) return;
      try {
        const { rows: [ss] } = await query(
          `SELECT 1 FROM classpulse_session_students WHERE session_id = $1 AND student_id = $2`,
          [sessionId, userId]
        );
        if (!ss) return;
        const { rows: [student] } = await query(
          `SELECT full_name FROM users WHERE id = $1`, [userId]
        );
        io.to(`classpulse:dashboard:${sessionId}`).emit('classpulse:help_request', {
          studentId:   userId,
          studentName: student?.full_name || 'Student',
          message:     (typeof message === 'string' ? message.slice(0, 500) : null),
          ts:          Date.now(),
        });
      } catch {}
    });

    on('disconnect', () => {});
  });

  // ---------------------------------------------------------------------------
  // Internal event bus → WebSocket bridge
  // ---------------------------------------------------------------------------

  const logged = (what, handler) => async (...args) => {
    try { await handler(...args); } catch (err) { console.error(`[socket] ${what}: ${err.message}`); }
  };
  // Who a connection belongs to now, also one on another server of the cluster.
  const userOf = (s) => (s.data?.claims ? loadUser(s.data.claims) : null);

  // Tells everyone in a notice room. allowed(user) says whether someone with a limited
  // role may hear about this one.
  const notify = logged('notice', async (room, event, payload, allowed, except) => {
    (except ? io.to(room).except(except) : io.to(room)).emit(event, payload);
    for (const s of await io.in(`${room}:places`).fetchSockets()) {
      if (except && s.rooms.has(except)) continue;
      const user = await userOf(s);
      if (user && await allowed(user)) s.emit(event, payload);
    }
  });
  const about = (studentId, permission) => user => places.covers(user, studentId, permission);

  // Someone's roles changed, or the places of one: the rooms follow at once.
  events.on('access:changed', logged('rooms', async ({ userIds }) => {
    const sockets = await io.in(userIds.map(id => `student:${id}`)).fetchSockets();
    for (const s of sockets) {
      const user = await userOf(s);
      if (!user) continue;
      const now = noticeRooms(user);
      if (now.length) s.join(now);
      for (const room of s.rooms) {
        const [, kind, id] = /^(class|liveview):(.+)$/.exec(room) || [];
        const gone = kind === 'class' ? !await maySeeClass(user, id)
          : kind === 'liveview' ? !await mayWatchStudent(user, id)
            : room.replace(/:places$/, '') in NOTICES && !now.includes(room);
        if (gone) s.leave(room);
      }
    }
  }));

  // Policy updates: push to student's extension so it reloads its DNR rules
  events.on('account:signed_out', ({ userId }) => io.in(`account:${userId}`).disconnectSockets(true));

  events.on('policy:updated', ({ studentId }) => {
    if (studentId) {
      io.to(`student:${studentId}`).emit('policy:updated', { studentId });
      io.to(`my-lesson:${studentId}`).emit('my_lesson:changed');
    }
  });
  events.on('lesson:signed_out', ({ ids }) => io.in(ids.map(id => `lesson-sign-in:${id}`)).disconnectSockets(true));

  // A change that can reach every student. Each signed-in student's policy is
  // worked out again when their device hears about it, a few at a time: a
  // thousand take about 20 seconds. Changes made meanwhile get one next round.
  const BATCH = 10, EVERY_MS = 200;
  const signedIn = () => [...io.sockets.sockets.values()].filter(s => s.user?.role === 'student' && !s.user.lessonSignIn);
  setSignedIn(() => signedIn().map(s => s.user.userId));
  let telling = false, changedAgain = false;
  events.on('policies:changed', async () => {
    if (telling) { changedAgain = true; return; }
    telling = true;
    do {
      await sleep(EVERY_MS); // one round for changes made together
      changedAgain = false;
      const students = signedIn();
      for (let i = 0; i < students.length; i += BATCH) {
        const batch = students.slice(i, i + BATCH);
        await forget(batch.map(s => s.user.userId)).catch(err => console.error('[policy] could not clear:', err.message));
        for (const s of batch) s.emit('policy:updated', { studentId: s.user.userId });
        await sleep(EVERY_MS);
      }
    } while (changedAgain);
    telling = false;
  });

  // The ids of a student's classes. Kept for a minute, so that opening
  // pages doesn't ask the database each time, and a new student shows up soon.
  async function classesOf(studentId) {
    const cacheKey = `student:classes:${studentId}`;
    const cached = await redis.get(cacheKey);
    if (cached) return JSON.parse(cached);
    const { rows } = await query('SELECT class_id FROM class_members WHERE student_id = $1', [studentId]);
    const classIds = rows.map(r => r.class_id);
    await redis.set(cacheKey, JSON.stringify(classIds), 'EX', 60);
    return classIds;
  }

  events.on('unblock:requested', request => notify('unblock-requests', 'unblock:requested', request,
    user => places.coversRequest(user, request.id, 'unblock_requests.edit')));

  // Whoever asked, on any page they have open. The others who may answer only
  // need to know that it's done.
  events.on('unblock:answered', ({ userId, ...request }) => {
    if (userId) io.to(`student:${userId}`).emit('unblock:answered', request);
    io.to(['unblock-requests', 'unblock-requests:places']).emit('unblock:done', { id: request.id });
  });

  // The same for Penalty Box requests. userId is the teacher who asked.
  events.on('penalty:requested', request => notify('penalty-requests', 'penalty:requested', request,
    about(request.studentId, 'penalty_box_requests.edit')));
  events.on('penalty:answered', ({ userId, ...request }) => {
    if (userId) io.to(`student:${userId}`).emit('penalty:answered', request);
    io.to(['penalty-requests', 'penalty-requests:places']).emit('penalty:done', { id: request.id });
  });

  // Student tab activity: forward to all class rooms the student belongs to
  events.on('student:activity', async ({ studentId, url, title, ts, event, action, block_reason }) => {
    if (!studentId) return;

    try {
      const classIds = await classesOf(studentId);

      const offTaskSince = await liveClass.saw({ studentId, url, title, ts, event, action, block_reason }).catch(() => null);
      const payload = { studentId, url, title, ts, event, action, block_reason, off_task_since: offTaskSince };
      for (const classId of classIds) {
        io.to(`class:${classId}`).emit('student:activity', payload);
      }

      // ClassPulse: bridge off-task navigation into active sessions
      for (const classId of classIds) {
        try {
          const sessionId = await redis.get(`classpulse:class:${classId}:session`);
          if (!sessionId) continue;

          const offtaskKey = `classpulse:session:${sessionId}:offtask`;
          const onPulsePage = onLesson(url);
          if (event !== 'closed') io.to(`classpulse:dashboard:${sessionId}`).emit('classpulse:where', { studentId, page: onPulsePage ? null : { title, url } });

          // Students who may use other tabs are only off task on a page that
          // counts as that in the class too
          const { rows: [session] } = await query('SELECT classroom_lock_enabled AS locked FROM classpulse_sessions WHERE id = $1', [sessionId]);
          if (onPulsePage || (!session?.locked && !offTaskSince)) {
            await redis.hdel(offtaskKey, studentId);
          } else {
            await redis.hset(offtaskKey, studentId, String(Date.now()));
            await redis.expire(offtaskKey, 28800);
            io.to(`classpulse:dashboard:${sessionId}`).emit('classpulse:off_task_alert', {
              studentId, url, title, ts: Date.now(),
            });
          }

          const focusRaw = await redis.hgetall(offtaskKey).catch(() => null);
          const focusData = {};
          if (focusRaw) {
            for (const [sid, stamp] of Object.entries(focusRaw)) focusData[sid] = parseInt(stamp, 10);
          }
          const score = await calcPulseScore(sessionId, focusData);
          io.to(`classpulse:dashboard:${sessionId}`).emit('classpulse:pulse_score', score);
        } catch {}
      }
    } catch (err) {
      console.error('[socket] student:activity forwarding error:', err.message);
    }
  });

  // Lockdown escape attempt: forward to the owning class room so the
  // teacher's live ActiveLesson view shows it as it happens.
  events.on('lockdown:event', ({ studentId, classId, sessionId, eventType, detail }) => {
    if (!classId) return;
    io.to(`class:${classId}`).emit('lockdown:event', { studentId, sessionId, eventType, detail, ts: Date.now() });
  });

  // Screenshot captured: notify all class rooms the student belongs to
  events.on('student:screenshot', async ({ studentId, screenshotId, url, trigger, created_at }) => {
    if (!studentId) return;
    try {
      const classIds = await classesOf(studentId);
      const payload  = { studentId, screenshotId, url, trigger, created_at };
      for (const classId of classIds) {
        io.to(`class:${classId}`).emit('student:screenshot', payload);
      }
    } catch (err) { console.error('[socket] student:screenshot forwarding error:', err.message); }
  });

  // Raise hand: same class-room fanout as student:screenshot above. Ephemeral
  // (see routes/extension.js's /raise-hand) — nothing persisted, this is
  // just a live nudge to whichever teacher dashboards have this class open.
  events.on('student:raise_hand', async ({ studentId, ts }) => {
    if (!studentId) return;
    try {
      const classIds = await classesOf(studentId);
      const payload  = { studentId, ts };
      for (const classId of classIds) {
        io.to(`class:${classId}`).emit('student:raise_hand', payload);
      }
    } catch (err) { console.error('[socket] student:raise_hand forwarding error:', err.message); }
  });

  // High-severity safety event (risk_score >= 85). Goes right away to everyone
  // who may open Screenshots, whichever page they have open.
  events.on('safety:urgent_alert', (payload) => {
    notify('safety:screenshots', 'safety:urgent_alert', payload, about(payload.studentId, 'screenshots.view'));
  });

  // Never to the person whose chat it is.
  events.on('ai-chats:urgent', ({ userId, audience, ...payload }) => {
    notify(`ai-chats:${audience}`, 'ai-chats:urgent', payload, about(userId, NOTICES[`ai-chats:${audience}`]), `student:${userId}`);
  });

  // Upstream internet/DNS outage or recovery — same staff-wide broadcast as
  // the safety alert above, distinct event name/banner since this is an
  // infra concern, not a student-safety one.
  events.on('system:internet_alert', (payload) => {
    io.to('role:staff').emit('system:internet_alert', payload);
  });

  // Filter bypass detection -- a student-safety event (the filter has
  // stopped applying to this device), not an infra one. Goes to everyone who
  // may open Filter Bypass Alerts.
  events.on('safety:filter_bypass', (payload) => {
    notify('safety:filter-bypass', 'safety:filter_bypass', payload, about(payload.studentId, 'safety_alerts.view'));
  });

  // HA auto-promotion firing is an infra/ops event, not a student-safety or
  // general-staff one — superadmins only (see sockets join logic above).
  events.on('system:ha_auto_promote', (payload) => {
    io.to('role:superadmin').emit('system:ha_auto_promote', payload);
  });

  // Teacher-initiated screenshot request: push to student's extension socket
  events.on('teacher:screenshot_request', ({ studentId }) => {
    if (studentId) {
      io.to(`student:${studentId}`).emit('screenshot:request');
    }
  });

  // Admin Live View: ask the student's extension for one frame, then relay
  // whatever comes back to anyone currently watching that student. Nothing
  // here touches the database — see /extension/liveview-frame's comment for
  // why this is deliberately ephemeral.
  events.on('admin:liveview_request', ({ studentId, size }) => {
    if (studentId) {
      io.to(`student:${studentId}`).emit('liveview:request', { size });
    }
  });

  events.on('student:liveview_frame', ({ studentId, dataUrl, url, title, capturedAt, size, tabs, source }) => {
    if (studentId) {
      io.to(`liveview:${studentId}`).emit('liveview:frame', { studentId, dataUrl, url, title, capturedAt, size, tabs, source: source || 'browser' });
    }
  });

  // Remote device commands — same shape as screenshot_request above, one
  // event in, one matching command out to the student's extension socket.
  // For the lock history: the browsers this student has open.
  lockHistory.addSource(async (studentId) => {
    const found = new Map();
    for (const { handshake } of await io.in(`student:${studentId}`).fetchSockets()) {
      // The proxy in front of this server adds the last address.
      const ip = (handshake.headers['x-forwarded-for'] || handshake.address || '').split(',').pop().trim().replace('::ffff:', '');
      const system = lockHistory.systemOf(handshake.headers['user-agent']);
      found.set(`${ip} ${system}`, { place: 'chrome', system, ip });
    }
    return Promise.all([...found.values()].map(async d => ({ ...d, ...await lockHistory.deviceAt(d.ip, studentId) })));
  });

  events.on('teacher:lock_request', async ({ studentId, message, lockedBy, targetPath, allowPulse }) => {
    // Also covers ClassPulse, which locks everyone on the class list.
    if (!studentId || await includesNeverLocked([studentId]).catch(() => true)) return;
    // targetPath/allowPulse: ClassPulse focus-lock — the extension opens the
    // session page and exempts it from the overlay so students can still
    // answer questions while everything else is locked.
    io.to(`student:${studentId}`).emit('lock:engage', { message, lockedBy, targetPath, allowPulse });
    recordScreenLock(studentId, true).catch(() => {});
  });

  events.on('teacher:unlock_request', ({ studentId }) => {
    if (studentId) io.to(`student:${studentId}`).emit('lock:release');
    recordScreenLock(studentId, false).catch(() => {});
  });

  events.on('teacher:open_tab_request', ({ studentId, url }) => {
    if (studentId) io.to(`student:${studentId}`).emit('tab:open', { url });
  });

  events.on('teacher:close_tab_request', ({ studentId, tabId }) => {
    if (studentId) io.to(`student:${studentId}`).emit('tab:close', tabId != null ? { tabId } : undefined);
  });

  // Chat — every authenticated socket (student or staff) already joins its
  // own private room on connect (see above), so this same room works for
  // delivering to a teacher's own browser session, not just the extension.
  events.on('chat:new_message', ({ threadId, message, recipientIds }) => {
    for (const id of recipientIds || []) {
      io.to(`student:${id}`).emit('chat:message', { threadId, message });
    }
  });

  // Screen broadcasting (routes/liveView.js's class-broadcast/* routes) —
  // fans a teacher-captured frame out to every roster member's own private
  // room, same direction as the remote-device commands above (teacher ->
  // students), not the class:${classId} dashboard-fanout room those other
  // handlers use (that's teacher-facing only; students never join it).
  events.on('class:broadcast_frame', async ({ classId, teacherName, dataUrl }) => {
    try {
      const { rows } = await query('SELECT student_id FROM class_members WHERE class_id = $1', [classId]);
      for (const { student_id } of rows) {
        io.to(`student:${student_id}`).emit('broadcast:frame', { classId, teacherName, dataUrl });
      }
    } catch {}
  });

  events.on('class:broadcast_end', async ({ classId }) => {
    try {
      const { rows } = await query('SELECT student_id FROM class_members WHERE class_id = $1', [classId]);
      for (const { student_id } of rows) {
        io.to(`student:${student_id}`).emit('broadcast:end', { classId });
      }
    } catch {}
  });

  // ---------------------------------------------------------------------------
  // ClassPulse event bus → WebSocket bridge
  // ---------------------------------------------------------------------------

  // Teacher navigated: push new page to both student session room and dashboard
  events.on('classpulse:page_changed', ({ sessionId, page, ownPace }) => {
    if (!ownPace) io.to(`classpulse:session:${sessionId}`).emit('classpulse:page_changed', { page });
    io.to(`classpulse:dashboard:${sessionId}`).emit('classpulse:page_changed', { page });
  });

  // Flashcards: a student marked a card or sent an example, or the teacher changed
  // what the class does with them
  events.on('classpulse:cards_changed', ({ sessionId }) => {
    io.to(`classpulse:dashboard:${sessionId}`).emit('classpulse:cards_changed', {});
  });
  events.on('classpulse:cards_step', ({ sessionId }) => {
    io.to([`classpulse:session:${sessionId}`, `classpulse:dashboard:${sessionId}`]).emit('classpulse:cards_step', {});
  });

  // A timer, the right answer, the pace, or the quick check started over
  events.on('classpulse:run_changed', ({ sessionId }) => {
    io.to([`classpulse:session:${sessionId}`, `classpulse:dashboard:${sessionId}`]).emit('classpulse:run_changed', {});
  });
  // A student tapped the quick check, or opened another slide at their own pace
  events.on('classpulse:check_changed', ({ sessionId }) => {
    io.to(`classpulse:dashboard:${sessionId}`).emit('classpulse:check_changed', {});
  });

  // The teacher wrote on the slide
  events.on('classpulse:ink', ({ sessionId, ...ink }) => {
    io.to([`classpulse:session:${sessionId}`, `classpulse:dashboard:${sessionId}`]).emit('classpulse:ink', ink);
  });

  // New student response: push to teacher dashboard with student name,
  // then recalculate and broadcast the Pulse Score.
  events.on('classpulse:new_response', async ({ sessionId, questionId, studentId, studentName, responseType, textValue, optionIds, isHidden, responseCount }) => {
    io.to(`classpulse:dashboard:${sessionId}`).emit('classpulse:response', {
      questionId,
      studentId,
      studentName,
      responseType,
      textValue,
      optionIds,
      isHidden,
      responseCount,
      ts: Date.now(),
    });
    try {
      const offtaskKey = `classpulse:session:${sessionId}:offtask`;
      const focusRaw = await redis.hgetall(offtaskKey).catch(() => null);
      const focusData = {};
      if (focusRaw) {
        for (const [sid, stamp] of Object.entries(focusRaw)) focusData[sid] = parseInt(stamp, 10);
      }
      const score = await calcPulseScore(sessionId, focusData);
      io.to(`classpulse:dashboard:${sessionId}`).emit('classpulse:pulse_score', score);
    } catch {}
  });

  // The teacher hid or flagged an answer, or put drawings on the class screen
  events.on('classpulse:answers_changed', ({ sessionId }) => {
    io.to(`classpulse:dashboard:${sessionId}`).emit('classpulse:answers_changed', {});
  });

  // Student joined the session: notify teacher dashboard
  events.on('classpulse:student_joined', ({ sessionId, studentId, studentName }) => {
    io.to(`classpulse:dashboard:${sessionId}`).emit('classpulse:student_joined', {
      studentId, studentName, ts: Date.now(),
    });
  });

  // Session ended: dismiss both student join pages and teacher dashboard
  events.on('classpulse:session_ended', ({ sessionId }) => {
    io.to(`classpulse:session:${sessionId}`).emit('classpulse:session_ended', { sessionId });
    io.to(`classpulse:dashboard:${sessionId}`).emit('classpulse:session_ended', { sessionId });
  });

  // Classroom lock engaged/released: send to student session room so the join
  // page can show a "locked" banner and prevent navigation away.
  events.on('classpulse:lock_changed', ({ sessionId, locked, joinCode }) => {
    if (locked) {
      io.to(`classpulse:session:${sessionId}`).emit('classpulse:lock_engaged', { joinCode });
    } else {
      io.to(`classpulse:session:${sessionId}`).emit('classpulse:lock_released', {});
    }
    io.to(`classpulse:dashboard:${sessionId}`).emit('classpulse:lock_changed', { locked });
  });
};

module.exports = setupSockets;
