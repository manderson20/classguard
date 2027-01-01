// A changed policy counts at once, for every student, without all devices asking
// at the same moment. Uses the test database and Redis of CI.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');

test('a change to a policy clears every student and DNS, and tells devices a few at a time', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const { invalidateAllPolicies, policyKeys } = require('../src/services/policyResolver');
  const told = [];
  const socket = (role, i) => ({ user: { role, userId: `${role}-${i}` }, emit: (event, { studentId }) => told.push({ event, studentId, at: Date.now() }) });
  const sockets = new Map([...Array(30).keys()].map(i => [`s${i}`, socket('student', i)]));
  sockets.set('t', socket('teacher', 0));
  require('../src/sockets')({ use() {}, on() {}, to: () => ({ emit() {} }), sockets: { sockets } });
  const tag = `chg${Date.now().toString(36)}`;
  const { rows: [{ id }, { id: me }] } = await query(`INSERT INTO users (google_id, email, role) VALUES ($1, $2, 'student'), ($3, $4, 'student') RETURNING id`, [tag, `${tag}@s.example`, `${tag}-me`, `${tag}-me@s.example`]);
  sockets.set('me', socket('student', 30));
  sockets.get('me').user.userId = me;
  const mine = `student:policy:${me}:any`;
  const keys = [...policyKeys(id), 'classguard:policy:network-floor', 'classguard:dns:network-policy', 'classguard:dns:subnet-policies'];
  try {
    for (const key of keys) await redis.set(key, '{}', 'EX', 60);
    const { resolvePolicy } = require('../src/services/policyResolver');
    const many = await Promise.all([...Array(20)].map(() => resolvePolicy(id)));
    assert.ok(many.every(p => p.mode === many[0].mode) && many[0] !== many[1]);
    await redis.set(mine, '{}', 'EX', 60);
    await invalidateAllPolicies();
    assert.deepEqual(await redis.mget(keys), keys.map(() => null));
    await invalidateAllPolicies(); // right after: one round, not two
    for (let i = 0; i < 100 && told.length < 31; i++) await new Promise(done => setTimeout(done, 50));
    await new Promise(done => setTimeout(done, 800));
    assert.equal(told.length, 31);
    assert.equal(await redis.get(mine), null);
    assert.ok(told.every(t => t.event === 'policy:updated' && (t.studentId === me || t.studentId.startsWith('student-'))));
    assert.ok(told.at(-1).at - told[0].at >= 350, 'spread out');
  } finally {
    await query('DELETE FROM users WHERE id = ANY($1)', [[id, me]]);
  }
});
