// Limits for one person, so that one student can't slow ClassGuard down or fill
// its disk for everyone. Counted per account, never per address, because a whole
// school can sit behind one. Far above what a busy student uses.
const redis = require('../redis');

// Each bucket holds `burst`, and gains `perSecond` back.
class Allowance {
  constructor({ burst, perSecond }) {
    Object.assign(this, { burst, perSecond, people: new Map(), cleaned: 0 });
  }
  take(who, cost = 1, now = Date.now()) {
    if (now - this.cleaned > 60_000) this.clean(now);
    const last = this.people.get(who) || { left: this.burst, at: now };
    const left = Math.min(this.burst, last.left + Math.max(0, now - last.at) / 1000 * this.perSecond);
    const ok = left >= cost;
    this.people.set(who, { left: ok ? left - cost : left, at: now });
    return ok;
  }
  clean(now) {
    this.cleaned = now;
    for (const [who, { left, at }] of this.people) {
      if (left + (now - at) / 1000 * this.perSecond >= this.burst) this.people.delete(who);
    }
  }
}

// Requests from a student. A large one counts for more: 1 for each 50 KB.
const requests = new Allowance({ burst: 1500, perSecond: 10 });
// Asking whether a site may open and sending a safety picture or alert have their own, so
// that nothing else uses them up.
const opening  = new Allowance({ burst: 600, perSecond: 5 });
const pictures = new Allowance({ burst: 1500, perSecond: 5 });
const costOf = (req) => {
  const size = Number(req.headers['content-length']);
  return 1 + (Number.isFinite(size) ? size / 51_200 : req.headers['transfer-encoding'] ? 200 : 0);
};
function studentLimit(claims, req, res, next) {
  if (claims?.role !== 'student') return next();
  const bucket = req.path.endsWith('/extension/may-open') ? opening
    : /\/extension\/(?:screenshot|concern)$/.test(req.path) ? pictures : requests;
  if (bucket.take(claims.userId, costOf(req))) return next();
  res.set('Retry-After', '10').status(429).json({ error: 'That was a lot at once. Wait a few seconds, then try again.' });
}

// What one person can put on the disk in a day.
const DAILY_BYTES = 300 * 1024 * 1024;
async function roomOnDisk(userId, bytes) {
  const key = `fair-use:disk:${new Date().toISOString().slice(0, 10)}:${userId}`;
  const [[, total]] = await redis.multi().incrby(key, bytes).expire(key, 86_400).exec();
  if (total <= DAILY_BYTES) return true;
  await redis.decrby(key, bytes);
  return false;
}

// True for the first alert about this student and subject. Repeats within ten
// minutes are added to that alert. If Redis can't say, it is a new alert.
const ALERT_SECONDS = 600;
const alertKey = (userId, category) => `fair-use:alert:${userId}:${String(category).slice(0, 120)}`;
const firstAlert = (userId, category) =>
  redis.set(alertKey(userId, category), '1', 'EX', ALERT_SECONDS, 'NX').then(answer => answer === 'OK', () => true);
const forgetAlert = (userId, category) => redis.del(alertKey(userId, category)).catch(() => {});

module.exports = { Allowance, studentLimit, roomOnDisk, firstAlert, forgetAlert };
