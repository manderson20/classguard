// The key that signs the Chrome extension: made once, the same on every server,
// never replaced, and only for the server itself or another one in the cluster.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs     = require('node:fs');
const http   = require('node:http');
const os     = require('node:os');
const path   = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const db = process.env.DATABASE_URL ? test : test.skip;
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.INTERNAL_SECRET = 'own-secret';
process.env.DB_WATCHDOG = 'off';
delete process.env.EXTENSION_SIGNING_KEY;

const { pool } = require('../src/db');
const config = require('../src/config');
const clusterLink = require('../src/services/clusterLink');
const primaryNode = require('../src/services/primaryNode');
const replaced = require('../src/services/replaced');
const extensionKey = require('../src/services/extensionKey');

const newKey = () => Buffer.from(crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
}).privateKey).toString('base64');
const KEY = newKey(), OTHER = newKey();

// What the database and the other servers say, without either.
let recorded, peers, primary, copy, asked, state;
const real = { query: pool.query, call: clusterLink.callServer, find: primaryNode.findPrimary, state: replaced.getState, role: config.node.role };
const pretend = () => {
  pool.query = async (sql, args) => {
    if (sql.includes('pg_is_in_recovery')) return { rows: [{ copy }] };
    if (sql.includes('FROM nodes')) return { rows: Object.keys(peers).map(node_id => ({ node_id, api_url: 'http://x' })) };
    if (sql.startsWith('SELECT value')) return { rows: recorded ? [{ value: recorded }] : [] };
    if (sql.startsWith('INSERT INTO settings')) { recorded = args[1]; return { rows: [] }; }
    throw new Error(`unexpected: ${sql}`);
  };
  clusterLink.callServer = async (node, { path: where }) => {
    asked.push(`${node.node_id} ${where.split('/').pop()}`);
    const key = peers[node.node_id];
    if (key === 'off') throw new Error('ECONNREFUSED');
    if (where.endsWith('link-check')) return { data: key === 'old version' ? { node_id: node.node_id } : { extension_id: key && extensionKey.idOf(key) } };
    return { data: { key } };
  };
  primaryNode.findPrimary = async () => primary && { nodeId: primary, request: (options) => clusterLink.callServer({ node_id: primary }, options) };
  replaced.getState = () => state;
};
const restore = () => {
  pool.query = real.query; clusterLink.callServer = real.call; replaced.getState = real.state; primaryNode.findPrimary = real.find; config.node.role = real.role;
  delete process.env.EXTENSION_SIGNING_KEY;
};
beforeEach(() => {
  recorded = null; peers = {}; primary = null; copy = false; asked = []; state = 'current';
  config.node.role = 'primary';
});

const pretending = (name, run) => test(name, async () => { pretend(); try { await run(); } finally { restore(); } });

test('the ID is the one Chrome gives the extension', () => {
  // Chrome: the first 32 hex digits of the public key's SHA-256, as a to p.
  const der = crypto.createPublicKey(Buffer.from(KEY, 'base64').toString()).export({ type: 'spki', format: 'der' });
  const hex = crypto.createHash('sha256').update(der).digest('hex');
  const id = extensionKey.idOf(KEY);
  assert.match(id, /^[a-p]{32}$/);
  assert.equal([...id].map(c => 'abcdefghijklmnop'.indexOf(c).toString(16)).join(''), hex.slice(0, 32));
  assert.equal(extensionKey.idOf('not a key'), null);
});

pretending('a new server makes a key, and the same one if it is asked again', async () => {
  const { key } = await extensionKey.getMissing(null);
  assert.ok(extensionKey.idOf(key));
  assert.equal((await extensionKey.getMissing(null)).key, key);
});

pretending('a server with a key never gets another', async () => {
  process.env.EXTENSION_SIGNING_KEY = KEY;
  recorded = extensionKey.idOf(OTHER);
  assert.deepEqual(await extensionKey.getMissing(null), { ready: true });
  assert.deepEqual(asked, []);
});

pretending('a standby gets the primary\'s key, and never makes one', async () => {
  config.node.role = 'standby'; copy = true;
  primary = 'main';
  peers = { main: null };
  assert.match((await extensionKey.getMissing(null)).waiting, /main doesn't have it yet/);
  peers.main = 'off';
  assert.match((await extensionKey.getMissing(null)).waiting, /can't be asked/);
  peers.main = KEY;
  assert.deepEqual(await extensionKey.getMissing(null), { key: KEY });
  primary = null;
  assert.match((await extensionKey.getMissing(null)).waiting, /isn't known/);
});

pretending('a server whose database is a copy counts as a standby', async () => {
  copy = true;
  assert.ok((await extensionKey.getMissing(null)).waiting);
});

pretending('a primary without a key takes the one a standby has', async () => {
  peers = { a: null, b: KEY };
  assert.deepEqual(await extensionKey.getMissing(null), { key: KEY });
});

pretending('a primary makes none while another server could have it', async () => {
  for (const other of ['off', 'old version']) {
    peers = { a: null, b: other };
    assert.match((await extensionKey.getMissing(null)).waiting, /^b could have it/);
  }
  peers = { a: null, b: null };
  assert.ok((await extensionKey.getMissing(null)).key);
});

pretending('a primary makes none when there was one before', async () => {
  recorded = extensionKey.idOf(KEY);
  assert.match((await extensionKey.getMissing(null)).waiting, /gone/);
  recorded = null;
  assert.match((await extensionKey.getMissing(extensionKey.idOf(KEY))).waiting, /gone/);
  peers = { a: OTHER };
  assert.match((await extensionKey.getMissing(extensionKey.idOf(KEY))).waiting, /gone/);
  peers = { a: OTHER, b: KEY };
  assert.deepEqual(await extensionKey.getMissing(extensionKey.idOf(KEY)), { key: KEY });
});

pretending('a primary that was replaced, or doesn\'t know yet, makes none', async () => {
  state = 'replaced';
  assert.match((await extensionKey.getMissing(null)).waiting, /Another server/);
  state = 'unknown';
  assert.equal((await extensionKey.getMissing(null)).soon, true);
});

pretending('the page shows who has it', async () => {
  process.env.EXTENSION_SIGNING_KEY = KEY;
  const id = extensionKey.idOf(KEY);
  const found = await extensionKey.status([['same', id], ['none', null], ['other', extensionKey.idOf(OTHER)], ['bad', 'unreadable'], ['older', undefined]]);
  assert.deepEqual(Object.fromEntries([...found].map(([n, s]) => [n, s.state])),
    { same: 'ok', none: 'missing', other: 'different', bad: 'unreadable', [config.node.id]: 'ok' });
  assert.ok(!JSON.stringify([...found]).includes(KEY));
});

// --- Who gets an answer ---
let server, base;
before(async () => {
  const app = require('express')();
  app.use('/api/v1/ha', require('../src/routes/ha'));
  server = http.createServer(app).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); server.close(); await pool.end(); });

db('only the server itself and the cluster get the key', async () => {
  process.env.EXTENSION_SIGNING_KEY = KEY;
  const { rows: [had] } = await pool.query(`SELECT value FROM settings WHERE key = 'cluster_secret'`);
  if (!had) await pool.query(`INSERT INTO settings (key, value) VALUES ('cluster_secret', 'shared')`);
  const admin = require('jsonwebtoken').sign({ userId: crypto.randomUUID(), role: 'superadmin' }, config.jwt.secret);
  const get = async (where, headers) => {
    const res = await fetch(`${base}/api/v1/ha/${where}`, { headers });
    return [res.status, (await res.text()).includes(KEY)];
  };
  try {
    for (const where of ['extension-key', 'extension-key-for']) {
      assert.equal((await get(where, {}))[1], false);
      assert.equal((await get(where, { authorization: `Bearer ${admin}` }))[1], false);
      assert.equal((await get(where, { 'x-internal-secret': 'wrong' }))[1], false);
    }
    assert.deepEqual(await get('extension-key', {}), [403, false]);
    assert.deepEqual(await get('extension-key', { 'x-internal-secret': 'own-secret' }), [200, false]); // it has one
    assert.deepEqual(await get('extension-key', { 'x-internal-secret': 'own-secret', 'x-real-ip': '10.0.0.9' }), [403, false]);
    assert.deepEqual(await get('extension-key-for', { 'x-internal-secret': 'own-secret' }), [403, false]);
    assert.deepEqual(await get('extension-key-for', { 'x-internal-secret': had?.value || 'shared', 'x-real-ip': '10.0.0.9' }), [200, true]);
  } finally {
    if (!had) await pool.query(`DELETE FROM settings WHERE key = 'cluster_secret'`);
    delete process.env.EXTENSION_SIGNING_KEY;
  }
});

// --- The script on the server ---
const SCRIPT = path.join(__dirname, '../../infrastructure/extension-key/sync-extension-key.sh');
async function runScript(env, answer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-key-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  // Notes the commands it was started with, like everyone on the server can see them.
  for (const name of ['docker', 'logger']) fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${dir}/commands"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, '.env'), env, { mode: 0o600 });
  const requests = [];
  const api = http.createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/health') return res.end('ok');
    res.statusCode = req.headers['x-internal-secret'] === 'quoted secret' ? 200 : 403;
    res.end(JSON.stringify(typeof answer === 'function' ? answer(req.url) : answer));
  }).listen(0, '127.0.0.1');
  await new Promise(r => api.once('listening', r));
  try {
    const { stdout, stderr } = await promisify(execFile)('bash', [SCRIPT], { env: {
      ...process.env, PATH: `${bin}:${process.env.PATH}`, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1',
      CLASSGUARD_DIR: dir, CLASSGUARD_STATE_DIR: dir, CLASSGUARD_API: `http://127.0.0.1:${api.address().port}` } });
    const commands = fs.existsSync(path.join(dir, 'commands')) ? fs.readFileSync(path.join(dir, 'commands'), 'utf8') : '';
    return { env: fs.readFileSync(path.join(dir, '.env'), 'utf8'), mode: fs.statSync(path.join(dir, '.env')).mode & 0o777,
      out: stdout + stderr + commands, restarted: commands.includes('compose up'), requests, left: fs.readdirSync(dir).filter(f => f.startsWith('.env.')) };
  } finally {
    api.closeAllConnections(); api.close();
    fs.rmSync(dir, { recursive: true });
  }
}
const ENV = `A=1\nINTERNAL_SECRET="quoted secret"`;

test('the script writes the key into .env, and nowhere else', async () => {
  for (const line of ['', '\nEXTENSION_SIGNING_KEY=\nB=2']) {
    const got = await runScript(ENV + line, { key: KEY });
    assert.equal(got.env, `${ENV}\n${line ? 'B=2\n' : ''}EXTENSION_SIGNING_KEY=${KEY}\n`);
    assert.equal(got.mode, 0o600);
    assert.ok(got.restarted);
    assert.ok(!got.out.includes(KEY.slice(0, 40)));
    assert.deepEqual(got.left, []);
  }
});

test('the script leaves a key alone, and restarts only for one the API hasn\'t read', async () => {
  const env = `${ENV}\nEXTENSION_SIGNING_KEY=${KEY}\n`;
  const ready = await runScript(env, { ready: true });
  assert.deepEqual([ready.env, ready.restarted], [env, false]);
  const unread = await runScript(env, { ready: false, key: OTHER });
  assert.deepEqual([unread.env, unread.restarted], [env, true]);
  assert.ok(unread.requests[0].endsWith('?only_check=1'));
});

test('the script changes nothing without a usable answer', async () => {
  for (const answer of [{ waiting: 'not yet', soon: false }, {}]) {
    const got = await runScript(ENV, answer);
    assert.deepEqual([got.env, got.restarted], [ENV, false]);
  }
  await assert.rejects(runScript(ENV, { key: 'x\nNODE_ROLE=primary' }));
  const refused = await runScript('INTERNAL_SECRET=wrong\n', { key: KEY });
  assert.deepEqual([refused.env, refused.restarted], ['INTERNAL_SECRET=wrong\n', false]);
});
