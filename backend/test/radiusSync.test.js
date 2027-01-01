process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../src/db');
const network = require('../src/services/network');
const { syncNasFromControllers } = require('../src/services/radiusSync');
const { generateEapMod } = require('../src/services/keepalived');

test('an access point that is offline during a sync stays allowed', async () => {
  const saved = [];
  mock.method(network, 'getAdapter', () => ({
    fetchDevices: async () => [{ mac: 'aa', ip: '10.0.0.2', name: 'Gym', type: 'uap', isOnline: false }],
  }));
  mock.method(pool, 'query', async (sql) => {
    if (sql.includes('FROM network_controllers')) return { rows: [{ name: 'c', vendor: 'unifi' }] };
    if (sql.includes('FROM settings')) return { rows: [{ value: 's' }] };
    saved.push(sql);
    return { rows: [] };
  });
  assert.equal((await syncNasFromControllers()).synced, 1);
  assert.match(saved[0], /\$6,true\)/);
  assert.doesNotMatch(saved[0].split('DO UPDATE')[1], /is_active/);
});

test('PEAP, which cannot work with Google, is not offered', () => {
  assert.doesNotMatch(generateEapMod({ certAuth: true }), /^\s*peap \{/m);
});
