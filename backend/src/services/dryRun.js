// Passive Mode outside the DNS engine: what each student's Chrome is told while
// it is on, and keeping every server of a cluster in step. It stays on until
// someone turns it off, or ends by itself at state.expiresAt.
//
// "Dry run" is its older name. It lives on in the Redis key, the setting, the
// dry_run_blocked action in DNS logs and the dryRun flag Chrome gets, because
// other servers, stored logs and installed extensions still use those.
const { query } = require('../db');
const redis = require('../redis');

const KEY = 'classguard:dry-run';
const SETTING = 'dry_run_state';
// Students in passive mode's test classes, for whom blocking stays on. The DNS
// engine reads it too.
const TEST_KEY = 'classguard:passive-test-students';

const isLive = state => !!state && (!state.expiresAt || state.expiresAt > Date.now());

// If Redis can't be read, the last answer still counts: a short outage must not
// start blocking a school that is only watching.
let last = null;
async function currentState() {
  try {
    const raw = await redis.get(KEY);
    try { last = JSON.parse(raw); } catch { last = null; }
  } catch { /* keep the last answer */ }
  return isLive(last) ? last : null;
}

// The state as it applies to one student: none for a student in a test class
// of passive mode. If that can't be looked up, they are treated like the rest.
async function stateFor(studentId) {
  const state = await currentState();
  if (!state || !studentId) return state;
  const testing = await redis.sismember(TEST_KEY, studentId).catch(() => 0);
  return testing ? null : state;
}

const isOn = async studentId => !!(await stateFor(studentId));

// The policy as Chrome should apply it right now. While passive mode is on, its
// block rules are taken out, and so is what changes pages without blocking them.
// Lessons, Penalty Box and test locks stay, since a person started those on
// purpose. Not cached, so it ends as soon as passive mode does.
async function forChrome(policy, studentId) {
  const state = await stateFor(studentId);
  if (!policy || !state) return policy;
  return {
    ...policy,
    dryRun: true,
    passive: true,
    resolvedDenyDomains: [],
    // In a class, sites on the teacher's list that only the school blocks open.
    ...(policy.mode === 'lesson' && {
      resolvedAllowDomains: [...policy.resolvedAllowDomains, ...(policy.lessonSchoolBlocked || [])], lessonSchoolBlocked: [],
    }),
    defaultAction: 'allow',
    resolvedUrlRules: (policy.resolvedUrlRules || []).filter(r => r.rule_type !== 'deny'),
    block_direct_ip: false,
    safe_search: false,
    block_ai_overviews: false,
    block_ai_mode: false,
    block_google_lens: false,
    youtube_restricted: 'off',
    youtube_categories: { mode: 'off' },
    googleAccountDomains: [],
  };
}

// The shared setting is written first. If Redis then fails, this server copies
// it from there within 15 seconds, like every other one. Without minutes it has
// no end. Changing the end while it is on keeps who turned it on, and when.
async function setPassive(on, who, minutes) {
  if (!on) {
    await query('DELETE FROM settings WHERE key = $1', [SETTING]);
    await redis.del(KEY);
    return null;
  }
  const before = await currentState();
  const state = {
    active: true, passive: true,
    enabledBy: before?.enabledBy ?? who, enabledAt: before?.enabledAt ?? Date.now(),
    ...(minutes && { expiresAt: Date.now() + minutes * 60_000 }),
  };
  await query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [SETTING, JSON.stringify(state)]);
  await syncTestStudents(); // before the switch, so they never go without blocking
  await store(state);
  return state;
}

const store = state => (state.expiresAt
  ? redis.set(KEY, JSON.stringify(state), 'PX', Math.max(state.expiresAt - Date.now(), 1))
  : redis.set(KEY, JSON.stringify(state)));

// Class lists change all the time, so this runs with every sync.
async function syncTestStudents() {
  const { rows } = await query(
    `SELECT DISTINCT m.student_id FROM passive_test_classes t
     JOIN classes c ON c.id = t.class_id AND c.is_active JOIN class_members m ON m.class_id = c.id`);
  const change = redis.multi().del(TEST_KEY);
  if (rows.length) change.sadd(TEST_KEY, ...rows.map(r => r.student_id));
  await change.exec();
}

// Each server's DNS engine reads its own Redis, but passive mode is switched on
// through one of them. The setting is in the shared database, so every server
// copies it from there. If the database can't be reached, nothing changes: it
// stays on, and an end time still counts.
async function syncState() {
  const { rows: [row] } = await query('SELECT value FROM settings WHERE key = $1', [SETTING]);
  let state = null;
  try { state = JSON.parse(row?.value ?? 'null'); } catch { /* unreadable means off */ }
  if (!state?.active || !isLive(state)) return redis.del(KEY);
  await syncTestStudents();
  return store(state);
}

module.exports = { currentState, isOn, forChrome, setPassive, syncTestStudents, syncState };
