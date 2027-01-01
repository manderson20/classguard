// When time counts as screen time. Run: npm test
import test   from 'node:test';
import assert from 'node:assert/strict';
import { look, confirm, WATCH_LIMIT_MS } from '../src/lib/screenTime.js';

const T = 1_800_000_000_000;
const S = 1000;
// Looks at [seconds, idle, watching] in order and returns the last state.
function run(looks, state) {
  let n = state?.stretches?.length || 0;
  for (const [at, idle, watching = false] of looks) state = look(state, { now: T + at * S, idle, watching, newId: () => `s${++n}` });
  return state;
}
const spans = (state) => state.stretches.map(x => [(x.start - T) / S, (x.end - T) / S]);
const every30 = (from, to, ...rest) => Array.from({ length: (to - from) / 30 + 1 }, (_, i) => [from + i * 30, ...rest]);

test('time in use is one stretch, and ends the moment it is locked', () => {
  const state = run([...every30(0, 120, 'active'), [130, 'locked'], [150, 'locked']]);
  assert.deepEqual(spans(state), [[0, 130]]);
  assert.equal(state.open, null);
});

test('sleep does not count, whatever happens after it', () => {
  assert.deepEqual(spans(run([...every30(0, 60, 'active'), [40_000, 'active'], [40_030, 'active']])), [[0, 60], [40_000, 40_030]]);
  assert.deepEqual(spans(run([...every30(0, 60, 'active'), [40_000, 'locked']])), [[0, 60]]);
});

test('a video counts, but not forever, and not on a locked screen', () => {
  const limit = WATCH_LIMIT_MS / S;
  const left = run([[0, 'active'], ...every30(30, limit + 6000, 'idle', true)]);
  assert.deepEqual(spans(left), [[0, limit]]);
  assert.deepEqual(spans(run([[0, 'active'], [30, 'locked', true], [60, 'locked', true]])), [[0, 30]]);
  const touched = run([[0, 'active'], ...every30(30, 6000, 'idle', true), [6030, 'active'], ...every30(6060, 9000, 'idle', true)]);
  assert.deepEqual(spans(touched), [[0, 9000]], 'a touch starts the limit again');
});

test('a clock that is changed never adds time', () => {
  assert.deepEqual(spans(run([[1000, 'active'], [1030, 'active'], [10, 'active'], [40, 'active']])), [[1000, 1030], [10, 40]]);
});

test('what the server confirmed is dropped, except what is still going on or grew', () => {
  const state = run([[0, 'active'], [30, 'locked'], [60, 'active'], [90, 'active']]);
  assert.deepEqual(spans(confirm(state, state.stretches)), [[60, 90]]);
  const done = run([[120, 'locked']], state);
  assert.deepEqual(spans(confirm(done, state.stretches)), [[60, 120]]);
  assert.deepEqual(spans(confirm(done, done.stretches)), []);
});

test('nothing is kept for someone who is not recorded', () => {
  assert.deepEqual(spans(run([[0, 'active'], [30, 'active']], { stretches: [], off: true })), []);
});

test('the school\'s time without a touch is followed without a restart', async () => {
  const stored = {}, asked = [], intervals = [];
  globalThis.chrome = {
    storage: { local: { get: async (k) => ({ [k]: stored[k] }), set: async (v) => { Object.assign(stored, v); } } },
    idle:    { queryState: async (s) => { asked.push(s); return 'active'; }, setDetectionInterval: (s) => intervals.push(s) },
  };
  const { recordScreenTime, screenTimeSent, followIdleSetting } = await import('../src/lib/screenTime.js');
  const answer = (more) => screenTimeSent({ stretches: [] }, { record_screen_time: true, ...more });
  await followIdleSetting();
  await recordScreenTime();
  await answer({ screen_time_idle_minutes: 20 });
  await answer({ screen_time_idle_minutes: 20 });
  await recordScreenTime();
  await answer({});
  await answer({ screen_time_idle_minutes: 'x' });
  await recordScreenTime();
  await answer({ record_screen_time: false, screen_time_idle_minutes: 15 });
  assert.deepEqual(asked, [600, 1200, 1200]);
  assert.deepEqual(intervals, [600, 1200, 900]);
  delete globalThis.chrome;
});
