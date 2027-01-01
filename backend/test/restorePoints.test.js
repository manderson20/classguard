// Restore points as the Backup & Restore page sees them. The host's side is
// covered by infrastructure/restore-points/test.sh.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const os     = require('node:os');
const path   = require('node:path');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.INTERNAL_SECRET = 'test-internal';
process.env.DB_WATCHDOG = 'off';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-points-'));
process.env.RESTORE_POINT_DIR = dir;
const save = (id, extra) => fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({
  id, created_at: '2026-12-01T00:00:00Z', reason: 'update', version: '0.42.0', commit: 'abc', size: 5, ...extra }));

let pool, restorePoints, server, base;
const call = async (method, url, body, headers = { 'x-internal-secret': 'test-internal' }) => {
  const res = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  restorePoints = require('../src/services/restorePoints');
  await pool.query('DELETE FROM restore_point_tasks');
  const app = require('express')();
  app.use(require('express').json());
  app.use('/backup', require('../src/routes/backup'));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/backup`;
});

after(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  if (!HAS_DB) return;
  server.close();
  await pool.query(`DELETE FROM restore_point_copies WHERE node_id LIKE 'rp-%'`);
  await pool.query(`DELETE FROM nodes WHERE node_id LIKE 'rp-%'`);
  await pool.query('DELETE FROM restore_point_tasks');
  await pool.query(`DELETE FROM audit_log WHERE target_type = 'restore_point'`);
  await pool.end();
});

test('lists the files newest first and leaves out what it cannot read', options, async () => {
  save('20261201T000000Z');
  save('20261202T000000Z', { commit: '' });
  fs.writeFileSync(path.join(dir, '20261203T000000Z.json'), '{ half');
  fs.writeFileSync(path.join(dir, 'other.json'), '{}');
  const { body } = await call('GET', '/restore-points');
  assert.deepEqual(body.points.map(p => [p.id, p.restorable]), [['20261202T000000Z', false], ['20261201T000000Z', true]]);
  assert.equal(body.task, null);
});

test('a restore needs the confirmation, an existing point and a known version', options, async () => {
  const restore = (id, body) => call('POST', `/restore-points/${id}/restore`, body);
  assert.equal((await restore('20261201T000000Z', {})).status, 400);
  assert.equal((await restore('20250101T000000Z', { confirm: 'RESTORE' })).status, 404);
  assert.equal((await restore('..%2Fother', { confirm: 'RESTORE' })).status, 404);
  assert.equal((await restore('20261202T000000Z', { confirm: 'RESTORE' })).status, 409);
  assert.equal(await restorePoints.currentTask(), null);
});

test('one task at a time, and no update during a restore', options, async () => {
  assert.equal((await call('POST', '/restore-points/20261201T000000Z/restore', { confirm: 'RESTORE' })).status, 202);
  assert.equal((await restorePoints.currentTask()).version, '0.42.0');
  assert.equal(await restorePoints.isRestoring(), true);
  assert.equal((await call('POST', '/restore-points', {})).status, 409);
  assert.equal((await call('DELETE', '/restore-points/20261201T000000Z')).status, 409);
  await pool.query(`UPDATE restore_point_tasks SET status = 'completed', completed_at = NOW()`);
  assert.equal((await call('POST', '/restore-points', { note: ' before summer ' })).status, 202);
  const { rows: [task] } = await pool.query(`SELECT note FROM restore_point_tasks WHERE kind = 'create'`);
  assert.equal(task.note, 'before summer');
});

test('shows what each standby has copied, and deletes what only a standby has', options, async () => {
  await pool.query(`UPDATE restore_point_tasks SET status = 'completed', completed_at = NOW()`);
  await pool.query(`INSERT INTO nodes (node_id, hostname, ip, ha_role, is_active) VALUES
    ('rp-two', 'rp-two', '10.9.0.2', 'standby', true), ('rp-three', 'rp-three', '10.9.0.3', 'standby', true), ('rp-wrong', 'rp-wrong', '10.9.0.4', 'primary', true)`);
  const point = (id) => ({ id, version: '0.45.0', created_at: '2026-12-01T00:00:00Z', reason: 'manual', size: 5 });
  await pool.query(`INSERT INTO restore_point_copies (node_id, points, state) VALUES ('rp-two', $1, 'ok')`,
    [JSON.stringify([point('20261202T000000Z'), point('20261101T000000Z')])]);
  const mine = async () => (await call('GET', '/restore-points')).body.copies.filter(s => s.node_id.startsWith('rp-'));
  assert.deepEqual((await mine()).map(s => [s.name, s.state, s.stale, s.points.length]), [['rp-three', null, false, 0], ['rp-two', 'ok', false, 2], ['rp-wrong', null, false, 0]]);
  assert.equal(await restorePoints.serversBehind(), (await restorePoints.copies()).filter(s => s.role === 'standby').length - 1);
  await pool.query(`UPDATE restore_point_copies SET updated_at = NOW() - INTERVAL '1 hour'`);
  assert.equal((await mine())[1].stale, true);

  assert.equal((await call('POST', '/restore-points/20261101T000000Z/restore', { confirm: 'RESTORE' })).status, 404);
  assert.equal((await call('DELETE', '/restore-points/20261101T000000Z')).status, 202);
  const local = await call('GET', '/restore-points/local');
  assert.deepEqual(local.body.points.map(p => p.id), ['20261202T000000Z', '20261201T000000Z']);
});

test('a standby that cannot reach the database says why through its API', options, async () => {
  const file = path.join(dir, 'copy-status');
  const write = (at, problem) => fs.writeFileSync(file, JSON.stringify({ at, problem }));
  assert.equal(restorePoints.copyProblem(1000), null);
  assert.match(restorePoints.copyProblem(3_600_000), /isn't running/);
  write(new Date().toISOString(), '');
  assert.equal(restorePoints.copyProblem(3_600_000), null);
  write(new Date().toISOString(), 'No connection');
  assert.equal(restorePoints.copyProblem(3_600_000), 'No connection');
  write('2026-01-01T00:00:00Z', '');
  assert.match(restorePoints.copyProblem(3_600_000), /isn't running/);

  const two = async () => (await restorePoints.copies()).find(s => s.node_id === 'rp-two');
  const held = (await two()).points.length;
  await restorePoints.noteCopyProblem('rp-two', 'No connection');
  const { state, error, stale, points } = await two();
  assert.deepEqual([state, error, stale, points.length], ['failed', 'No connection', false, held]);
});

test('needs an account', options, async () => {
  assert.equal((await call('GET', '/restore-points', undefined, {})).status, 401);
  assert.equal((await call('GET', '/restore-points/local', undefined, {})).status, 401);
});
