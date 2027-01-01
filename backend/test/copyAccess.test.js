// Which servers may copy the database (pg_hba.conf), with a made-up cluster.
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
process.env.NODE_ID = 'one';
process.env.APP_URL = 'https://192.0.2.1';
const fs = require('node:fs');
const path = require('node:path');
const file = process.env.PG_HBA_FILE = path.join(fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hba-')), 'pg_hba.conf');

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../src/db');
const copyAccess = require('../src/services/copyAccess');

let cluster, reloads;
pool.query = async (sql, args) => {
  if (cluster.postgres) return cluster.postgres(sql, args);
  if (sql.includes('FROM nodes')) return { rows: cluster.nodes.map(ip => ({ api_url: `https://${ip}` })) };
  if (sql.includes('radius_ha_config')) return { rows: [{ address: '192.0.2.100' }] };
  if (sql.includes('pg_stat_replication')) return { rows: cluster.connected.map(address => ({ address })) };
  if (sql.includes('pg_replication_slots')) return { rows: [{ standby: cluster.standby || false, waiting: cluster.waiting || 0 }] };
  reloads += 1;
  return { rows: [] };
};
const list = (...ips) => fs.writeFileSync(file, copyAccess.BASE + ips.map(ip => `hostssl replication replicator ${ip}/32 scram-sha-256\n`).join(''));
const check = async (times) => { for (let i = 0; i < times; i++) await copyAccess.keepUp(); return copyAccess.copiers(); };
beforeEach(async () => { reloads = 0; list(); cluster = { nodes: ['192.0.2.9'], connected: [] }; await check(1); list(); reloads = 0; });
after(() => fs.rmSync(path.dirname(file), { recursive: true }));

test('the file in the repository has the fixed rules and no server', () => {
  assert.equal(fs.readFileSync(path.join(__dirname, '../../infrastructure/postgres/pg_hba.conf'), 'utf8'), copyAccess.BASE);
});

test('an address that no server uses goes, but not while a copy is interrupted', async () => {
  cluster = { nodes: ['192.0.2.2'], connected: [], waiting: 1 };
  list('192.0.2.2', '198.51.100.7');
  assert.deepEqual(await check(30), ['192.0.2.2', '198.51.100.7'], 'the other server is off');
  cluster = { nodes: ['192.0.2.2'], connected: ['192.0.2.2'] };
  assert.deepEqual(await check(9), ['192.0.2.2', '198.51.100.7']);
  assert.equal(reloads, 0);
  assert.deepEqual(await check(1), ['192.0.2.2']);
  assert.equal(reloads, 1);
});

test('a server that copies from another address than its web address stays', async () => {
  cluster = { nodes: ['192.0.2.2'], connected: ['198.51.100.9'] };
  list('198.51.100.9');
  assert.deepEqual(await check(20), ['198.51.100.9', '192.0.2.2']);
});

test('servers that are missing are added at once, on a standby too', async () => {
  cluster = { nodes: ['192.0.2.2', '192.0.2.3', '192.0.2.100'], connected: ['192.0.2.2'] };
  assert.deepEqual(await check(1), ['192.0.2.2', '192.0.2.3'], 'not the shared address');
  cluster = { nodes: ['192.0.2.4'], connected: [], standby: true };
  assert.deepEqual(await check(1), ['192.0.2.2', '192.0.2.3', '192.0.2.4']);
  assert.deepEqual(await check(10), ['192.0.2.4']);
});

test('a single server ends up with an empty list', async () => {
  cluster = { nodes: [], connected: [] };
  list('198.51.100.7');
  assert.deepEqual(await check(10), []);
  assert.equal(fs.readFileSync(file, 'utf8'), copyAccess.BASE);
});

test('joining and removing a server', async () => {
  postgres([], []);
  await copyAccess.allow('https://192.0.2.5');
  await copyAccess.allow('https://localhost:3001');
  assert.deepEqual(copyAccess.copiers(), ['192.0.2.5', '127.0.0.1']);
  assert.equal(await copyAccess.remove({ node_id: 'five', api_url: 'https://192.0.2.5' }, []), true);
  assert.deepEqual(copyAccess.copiers(), ['127.0.0.1']);
});

// A postgres with these connections ({ pid, address, slot_name }) and slots.
// Connections in `stubborn` come back once.
function postgres(streams, slots, stubborn = []) {
  const log = { ended: [], dropped: [] };
  cluster.postgres = async (sql, [arg] = []) => {
    if (sql.includes('pg_terminate_backend')) {
      log.ended.push(arg);
      if (!stubborn.splice(stubborn.indexOf(arg) >>> 0, 1).length) streams = streams.filter(s => s.pid !== arg);
    } else if (sql.includes('pg_drop_replication_slot')) {
      if (slots.includes(arg) && !streams.some(s => s.slot_name === arg)) { slots = slots.filter(s => s !== arg); log.dropped.push(arg); }
    } else if (sql.includes('pg_stat_replication')) return { rows: streams };
    else if (sql.includes('pg_replication_slots')) return { rows: slots.filter(s => s === arg) };
    return { rows: [] };
  };
  return log;
}
const two = { node_id: 'two', api_url: 'https://192.0.2.2' }, three = { node_id: 'three', api_url: 'https://192.0.2.3' };
const stream = (pid, address, slot_name = null) => ({ pid, address, slot_name });

test('a removed server stops copying and the other one goes on', async () => {
  list('192.0.2.2', '192.0.2.3');
  const log = postgres([stream(2, '192.0.2.2', 'cg_two'), stream(3, '192.0.2.3', 'cg_three')], ['cg_two', 'cg_three'], [2]);
  assert.equal(await copyAccess.remove(two, [three]), true);
  assert.deepEqual(log, { ended: [2, 2], dropped: ['cg_two'] });
  assert.deepEqual(copyAccess.copiers(), ['192.0.2.3']);
});

test('a server that is off leaves no slot behind', async () => {
  list('192.0.2.2', '192.0.2.3');
  const log = postgres([stream(3, '192.0.2.3', 'cg_three')], ['cg_two', 'cg_three']);
  assert.equal(await copyAccess.remove(two, [three]), true);
  assert.deepEqual(log, { ended: [], dropped: ['cg_two'] });
});

test('a server that copies without a slot, or from another address, is stopped too', async () => {
  list('192.0.2.2', '198.51.100.9', '192.0.2.3');
  const log = postgres([stream(2, '192.0.2.2'), stream(4, '198.51.100.9', 'cg_two'), stream(3, '192.0.2.3')], ['cg_two']);
  assert.equal(await copyAccess.remove(two, [three]), true);
  assert.deepEqual(log.ended, [2, 4]);
  assert.deepEqual(copyAccess.copiers(), ['192.0.2.3']);
});

test('servers that share an address or a slot name with it stay connected', async () => {
  list('198.51.100.9');
  let log = postgres([stream(2, '198.51.100.9', 'cg_two'), stream(3, '198.51.100.9', 'cg_three')], ['cg_two', 'cg_three']);
  assert.equal(await copyAccess.remove(two, [three]), true);
  assert.deepEqual(log, { ended: [2], dropped: ['cg_two'] });
  assert.deepEqual(copyAccess.copiers(), ['198.51.100.9']);

  log = postgres([stream(3, '192.0.2.3', 'cg_a_b')], ['cg_a_b']);
  assert.equal(await copyAccess.remove({ node_id: 'a.b', api_url: 'https://192.0.2.2' }, [{ node_id: 'a-b', api_url: three.api_url }]), true);
  assert.deepEqual(log, { ended: [], dropped: [] });
});

test('each copy is measured by its slot, or by its address without one', async () => {
  const saved = {};
  cluster.postgres = async (sql, args = []) => {
    if (sql.includes('FROM nodes')) return { rows: [two, three, { node_id: 'four', api_url: 'https://192.0.2.4' }] };
    if (sql.includes('FULL JOIN')) return { rows: [
      { slot_name: 'cg_two', address: null, behind: '5000' }, { slot_name: null, address: '192.0.2.3', behind: '0' },
    ] };
    if (sql.startsWith('UPDATE')) saved[args[0]] = args[1] ?? null;
    return { rows: [] };
  };
  await copyAccess.measure();
  assert.deepEqual(saved, { two: '5000', three: '0', four: null, one: null });
});
