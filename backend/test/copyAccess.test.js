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
pool.query = async (sql) => {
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
  await copyAccess.allow('https://192.0.2.5');
  await copyAccess.allow('https://localhost:3001');
  assert.deepEqual(copyAccess.copiers(), ['192.0.2.5', '127.0.0.1']);
  await copyAccess.remove('https://192.0.2.5');
  assert.deepEqual(copyAccess.copiers(), ['127.0.0.1']);
});
