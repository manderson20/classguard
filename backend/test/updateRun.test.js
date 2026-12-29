// Update progress and history, against the real database. Needs the migrated
// test database that CI provides; without DATABASE_URL it is skipped.
const { test, before, after } = require('node:test');
const assert  = require('node:assert/strict');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

const tag = `t${Date.now()}`;
const [A, B] = [`${tag}-a`, `${tag}-b`];
let pool, run;

const schedule = (node, scheduled = 'NOW()') => pool.query(
  `INSERT INTO update_schedule (node_id, target_version, scheduled_at) VALUES ($1, '9.9.9', ${scheduled})`, [node]);
const current = async (node) => (await run.currentRun()).find(n => n.node_id === node);

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  run = require('../src/services/updateRun');
  for (const id of [A, B]) await pool.query(`INSERT INTO nodes (node_id, hostname, ip) VALUES ($1::text, $1::text, '10.0.0.1')`, [id]);
});

after(async () => {
  if (!HAS_DB) return;
  await pool.query(`DELETE FROM update_schedule WHERE node_id = ANY($1)`, [[A, B]]);
  await pool.query(`DELETE FROM nodes WHERE node_id = ANY($1)`, [[A, B]]);
  await pool.end();
});

test('follows one server from scheduled to completed', options, async () => {
  await schedule(A, `NOW() + INTERVAL '1 hour'`);
  assert.equal((await current(A)).running, false);

  await pool.query(`UPDATE update_schedule SET scheduled_at = NOW() WHERE node_id = $1`, [A]);
  assert.equal((await current(A)).running, true);

  await run.recordStep(A, 'build'); // not started yet, so ignored
  assert.equal((await current(A)).step, null);

  await run.recordStatus(A, 'in_progress');
  assert.equal((await current(A)).last_report_seconds, null);
  await run.recordStep(A, 'build');
  let node = await current(A);
  assert.equal(node.step, 'build');
  assert.ok(node.last_report_seconds <= 1);

  await run.recordStatus(A, 'completed', 'log');
  await run.recordStep(A, 'finish'); // a late report changes nothing
  node = await current(A);
  assert.deepEqual([node.status, node.step, node.running, node.cancelled], ['completed', 'build', false, false]);
});

test('picking up a crashed update keeps its start time', options, async () => {
  await schedule(B);
  await run.recordStatus(B, 'in_progress');
  await pool.query(`UPDATE update_schedule SET started_at = NOW() - INTERVAL '10 minutes' WHERE node_id = $1`, [B]);
  await run.recordStatus(B, 'in_progress');
  assert.ok((await current(B)).elapsed_seconds >= 600);
  await run.recordStatus(B, 'failed', run.CANCELLED);
  assert.equal((await current(B)).cancelled, true);
});

test('history has pages, newest first, without running updates', options, async () => {
  await pool.query(
    `INSERT INTO update_schedule (node_id, target_version, scheduled_at, status, created_at, completed_at)
     SELECT $1, '9.0.' || i, NOW(), 'completed', NOW() + i * INTERVAL '1 hour', NOW() FROM generate_series(1, 12) i`, [A]);
  await schedule(B);
  const first = await run.history('1');
  const second = await run.history('2');
  assert.equal(first.rows.length, 10);
  assert.equal(first.rows[0].target_version, '9.0.12');
  assert.deepEqual(second.rows.slice(0, 2).map(r => r.target_version), ['9.0.2', '9.0.1']);
  assert.ok(first.total >= 14);
  assert.ok(!first.rows.concat(second.rows).some(r => r.status === 'pending'));
  assert.equal((await run.history('nonsense')).page, 1);
});

test('only accepts plain step names', () => {
  const { isStep } = require('../src/services/updateRun');
  assert.ok(isStep('build'));
  for (const bad of ['', 'x'.repeat(31), '<b>', null, 5]) assert.ok(!isStep(bad));
});
