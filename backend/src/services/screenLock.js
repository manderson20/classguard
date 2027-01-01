// Remembers which students' screens a teacher has locked, so a class page
// opened (or reloaded) later shows the right Lock / Unlock state. The lock
// itself lives in the student's extension; this is only its mirror, kept up
// to date by the lock/unlock relay in sockets/index.js — the single path
// every lock and unlock (class cards, Live View, ClassPulse, End Class)
// goes through. Each node's Redis sees the requests made to that node,
// which is where the teacher's class page is served from too.
//
// The 12-hour expiry only stops a mirror entry outliving the school day if
// an unlock never came through this node; it isn't a lock timeout.
const redis = require('../redis');
const { query } = require('../db');

const LOCK_TTL_SECONDS = 12 * 60 * 60;

function screenLockKey(studentId) {
  return `teacher:screen_locked:${studentId}`;
}

// An unlock is remembered too, because a device that is offline misses it and
// would stay locked.
const unlockedKey = (studentId) => `teacher:screen_unlocked:${studentId}`;

async function recordScreenLock(studentId, locked) {
  if (!studentId) return;
  const [on, off] = locked ? [screenLockKey(studentId), unlockedKey(studentId)] : [unlockedKey(studentId), screenLockKey(studentId)];
  await redis.multi().set(on, '1', 'EX', LOCK_TTL_SECONDS).del(off).exec();
}

const wasUnlocked = async (studentId) => !!(await redis.exists(unlockedKey(studentId)));

// The name a student sees on the lock screen, or null.
async function lockerName(staffId) {
  const { rows: [user] } = await query('SELECT full_name FROM users WHERE id = $1', [staffId]);
  return user?.full_name?.trim().slice(0, 100) || null;
}

module.exports = { screenLockKey, recordScreenLock, wasUnlocked, lockerName };
