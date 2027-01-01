// Which servers may reach this one's database. Uses the test database of CI.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const path = require('node:path');
const fs = require('node:fs');
const tag = `peers${Date.now().toString(36)}`;
const hba = process.env.PG_HBA_FILE = path.join(fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'peers-')), 'pg_hba.conf');
process.env.NODE_ID = `${tag}-one`;
process.env.APP_URL = 'https://192.0.2.1';

const { test } = require('node:test');
const assert = require('node:assert/strict');

test('the other servers of a cluster may reach the database', { skip: !HAS_DB }, async () => {
  const express = require('express');
  const { query } = require('../src/db');
  const server = express().use('/ha', require('../src/routes/ha')).listen(0);
  const hosts = async () => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/ha/firewall-rules`);
    assert.equal(res.status, 200);
    const { cluster_hosts: list } = await res.json();
    return list && list.filter(h => h.startsWith('192.0.2.') || h.startsWith('198.51.100.') || h.includes(tag)).sort();
  };
  const node = (name, url, role = 'standby', active = true) => query(
    `INSERT INTO nodes (node_id, hostname, ip, role, ha_role, api_url, is_active) VALUES ($1, $1, '0.0.0.0', 'secondary', $3, $2, $4)
     ON CONFLICT (node_id) WHERE node_id IS NOT NULL DO UPDATE SET api_url = EXCLUDED.api_url`, [`${tag}-${name}`, url, role, active]);
  try {
    fs.writeFileSync(hba, 'host all all all scram-sha-256\n');
    await node('one', 'https://192.0.2.1', 'primary');
    assert.deepEqual(await hosts(), []);
    await node('two', 'https://192.0.2.2');
    assert.deepEqual(await hosts(), ['192.0.2.2']);
    // A third one that joins, and one that is off right now.
    await node('three', 'http://192.0.2.3:3001');
    await node('four', `https://four.${tag}.example`, 'standby', false);
    assert.deepEqual(await hosts(), ['192.0.2.2', '192.0.2.3', `four.${tag}.example`]);
    // Copies the database from another address than its web address.
    fs.appendFileSync(hba, 'hostssl replication replicator 198.51.100.9/32 scram-sha-256\n');
    assert.ok((await hosts()).includes('198.51.100.9'));
    // Servers that share one web address: leave the firewall alone.
    await node('two', 'https://192.0.2.1');
    assert.equal(await hosts(), null);
  } finally {
    server.close();
    fs.rmSync(path.dirname(hba), { recursive: true });
    await query('DELETE FROM nodes WHERE node_id LIKE $1', [`${tag}-%`]);
  }
});
