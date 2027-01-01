// Passwords are scrambled in the database, and every query still gives them
// readable. Needs the migrated test database.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { MARK, lock, unlock, fingerprint } = require('../src/services/secretBox');
const config = require('../src/config');
const clusterLink = require('../src/services/clusterLink');
const stored = require('../src/services/storedSecrets');

const withSecret = async (secret, run) => {
  const own = config.jwt.secret;
  config.jwt.secret = secret;
  try { return await run(); } finally { config.jwt.secret = own; }
};

test('text comes back, and is empty with another key', async () => {
  const text = lock('pä$$ word');
  assert.ok(text.startsWith(MARK) && !text.includes('word'));
  assert.notEqual(lock('same'), lock('same'));
  assert.equal(unlock(text), 'pä$$ word');
  assert.equal(unlock('plain'), 'plain');
  assert.equal(unlock(null), null);
  const mine = fingerprint();
  assert.equal(fingerprint(config.jwt.secret), mine);
  await withSecret('another', () => {
    assert.equal(unlock(text), '');
    assert.notEqual(fingerprint(), mine);
  });
});

test('no query compares a stored password in SQL', () => {
  const src = path.join(__dirname, '../src');
  const names = stored.TABLES.flatMap(t => t.columns).filter(c => c !== 'value' && c !== 'token' && c !== 'password');
  for (const file of fs.readdirSync(src, { recursive: true }).filter(f => f.endsWith('.js') && !f.includes('scripts'))) {
    const text = fs.readFileSync(path.join(src, file), 'utf8');
    for (const [, where] of text.matchAll(/\bWHERE\b([^`;]*)/g)) {
      for (const name of names) {
        assert.doesNotMatch(where.replace(/IS (NOT )?NULL/g, ''), new RegExp(`\\b${name}\\s*(=|LIKE|IN|IS DISTINCT)`, 'i'), `${file}: ${name}`);
      }
    }
  }
});

test('scrambled once every server can read it, and readable in every query', { skip: !HAS_DB }, async () => {
  const { query, pool } = require('../src/db');
  const express = require('express');
  const tag = `sec${Date.now().toString(36)}`;
  // Past db/index.js, as someone with a copy of the database sees it.
  const { Client } = require('pg');
  const raw = new Client({ connectionString: process.env.DATABASE_URL });
  await raw.connect();
  const inDatabase = async (sql, args) => Object.values((await raw.query(sql, args)).rows[0])[0];
  const KEY = 'zammad_token';
  // Other test files use the same database at the same time: only touch these.
  const tables = stored.TABLES.splice(0);
  const only = { settings: `key IN ('${KEY}', 'cluster_secret_only')`, radius_nas: `name = '${tag}'`, api_tokens: `name = 'printops_lookup'` };
  for (const t of tables) if (only[t.table]) stored.TABLES.push({ ...t, where: `${t.where || 'TRUE'} AND ${only[t.table]}` });
  const { rows: saved } = await query(`SELECT key, value FROM settings WHERE key = ANY($1)`, [[KEY, stored.AGREED, stored.NEXT]]);
  await query('DELETE FROM settings WHERE key = ANY($1)', [[KEY, stored.AGREED, stored.NEXT]]);
  const setting = () => inDatabase('SELECT value FROM settings WHERE key = $1', [KEY]);

  let peerSays; // what the other server answers
  mock.method(clusterLink, 'callServer', async (node) => {
    if (node.node_id !== tag) return { data: { secrets_id: fingerprint() } };
    if (!peerSays) throw new Error('ECONNREFUSED');
    return { data: { secrets_id: peerSays } };
  });
  await query(`INSERT INTO nodes (node_id, hostname, ip, api_url) VALUES ($1, $1, '203.0.113.77', 'http://203.0.113.77')`, [tag]);
  const { rows: [nas] } = await query(`INSERT INTO radius_nas (name, shortname, ip_address, shared_secret) VALUES ($1, $1, '203.0.113.78', 'radius-pw') RETURNING id`, [tag]);
  const { rows: [token] } = await query(`SELECT id, token, is_active FROM api_tokens WHERE name = 'printops_lookup'`);
  await query(`UPDATE api_tokens SET token = 'lookup-pw', is_active = true WHERE id = $1`, [token.id]);
  const server = express().use('/lookup', require('../src/routes/lookup')).listen(0);
  const lookup = async (value) => (await fetch(`http://127.0.0.1:${server.address().port}/lookup`, { headers: { 'x-classguard-token': value } })).status;
  try {
    await query('INSERT INTO settings (key, value) VALUES ($1, $2)', [KEY, 'zammad-pw']);
    await stored.sweep();
    assert.equal(await setting(), 'zammad-pw', 'not while a server is off');
    peerSays = 'other';
    await stored.sweep();
    assert.equal(await setting(), 'zammad-pw', 'nor while one has another key');
    assert.deepEqual((await stored.status()).waiting, [tag]);

    peerSays = fingerprint();
    await stored.sweep();
    const scrambled = await setting();
    assert.ok(scrambled.startsWith(MARK));
    assert.ok((await inDatabase('SELECT shared_secret FROM radius_nas WHERE id = $1', [nas.id])).startsWith(MARK));
    assert.equal((await query('SELECT value FROM settings WHERE key = $1', [KEY])).rows[0].value, 'zammad-pw');
    const client = await pool.connect();
    assert.equal((await client.query('SELECT shared_secret FROM radius_nas WHERE id = $1', [nas.id])).rows[0].shared_secret, 'radius-pw');
    client.release();
    assert.equal(await inDatabase(`SELECT COUNT(*)::int FROM settings WHERE key ~ '_only$' AND value LIKE '${MARK}%'`), 0, 'only secrets');
    await stored.sweep();
    assert.equal(await setting(), scrambled, 'done once');
    const status = await stored.status();
    assert.equal(status.readable, 0);
    assert.deepEqual(status.unreadable, []);
    assert.equal(JSON.stringify(status).includes('zammad-pw'), false);

    assert.ok((await inDatabase('SELECT token FROM api_tokens WHERE id = $1', [token.id])).startsWith(MARK));
    assert.equal(await lookup('lookup-pw'), 400, 'the API token still works, only the address is missing');
    assert.equal(await lookup('wrong'), 401);

    // A new password is found although that server is off now.
    peerSays = null;
    await query('UPDATE settings SET value = $2 WHERE key = $1', [KEY, 'new-pw']);
    await stored.sweep();
    assert.ok((await setting()).startsWith(MARK));

    // Another JWT_SECRET, such as after loading a copy of the database elsewhere.
    await withSecret('another', async () => {
      assert.ok((await stored.status()).unreadable.includes('zammad token'));
      assert.equal((await query('SELECT value FROM settings WHERE key = $1', [KEY])).rows[0].value, '');
    });

    // A backup brought the JWT_SECRET of the old server: readable until .env has it.
    peerSays = fingerprint('from-backup');
    await stored.pauseFor('from-backup');
    assert.equal(await setting(), 'new-pw');
    await stored.sweep();
    assert.equal(await setting(), 'new-pw', 'waits for .env');
    assert.equal((await stored.status()).needs_env, true);
    await withSecret('from-backup', async () => {
      mock.method(clusterLink, 'callServer', async () => ({ data: { secrets_id: fingerprint() } }));
      await stored.sweep();
      assert.ok((await setting()).startsWith(MARK));
      assert.equal((await query('SELECT value FROM settings WHERE key = $1', [KEY])).rows[0].value, 'new-pw');
      assert.equal((await stored.status()).needs_env, false);
      await stored.pauseFor(process.env.JWT_SECRET); // back to the key of the other tests
    });
  } finally {
    server.close();
    await query('DELETE FROM nodes WHERE node_id = $1', [tag]);
    await query('DELETE FROM radius_nas WHERE id = $1', [nas.id]);
    await query('DELETE FROM settings WHERE key = ANY($1)', [[KEY, stored.AGREED, stored.NEXT]]);
    for (const s of saved) await query('INSERT INTO settings (key, value) VALUES ($1, $2)', [s.key, s.value]);
    await query('UPDATE api_tokens SET token = $2, is_active = $3 WHERE id = $1', [token.id, token.token, token.is_active]);
    await raw.end();
  }
});
