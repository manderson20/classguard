// The keys a restored backup brings: which are used, who may see them, and that the
// script leaves .env as it was when the API doesn't start with them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs   = require('node:fs');
const http = require('node:http');
const os   = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const certs = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-keys-'));
process.env.TLS_CERT_DIR = certs;
process.env.EXTENSION_SIGNING_KEY = 'O'.repeat(2000);
const { pool } = require('../src/db');
const keys = require('../src/services/restoredKeys');

const BACKUP = { JWT_SECRET: 'j'.repeat(64), EXTENSION_SIGNING_KEY: 'K'.repeat(2000) };
// This server, as the database describes it. Collects what is changed there.
const on = async (t, here, run) => {
  const sql = [];
  t.mock.method(pool, 'query', async (text, args) => { sql.push([text, args]); return { rows: [{ extension_in_use: false, other_servers: false, ...here }] }; });
  await run(sql);
};

test('a new server takes both keys', (t) => on(t, {}, async () => {
  assert.deepEqual(await keys.choose(BACKUP), { use: BACKUP, kept: [], missing: [] });
  assert.deepEqual(await keys.choose({ JWT_SECRET: process.env.JWT_SECRET, EXTENSION_SIGNING_KEY: 'O'.repeat(2000) }), { use: {}, kept: [], missing: [] });
}));

test('the extension key stays when Chromebooks use it, unless chosen otherwise', (t) => on(t, { extension_in_use: true }, async () => {
  const kept = await keys.choose(BACKUP);
  assert.deepEqual([Object.keys(kept.use), kept.kept.map(k => k.key)], [['JWT_SECRET'], ['EXTENSION_SIGNING_KEY']]);
  assert.deepEqual((await keys.choose(BACKUP, { replaceExtensionKey: true })).use, BACKUP);
}));

test('a server in a cluster keeps its keys', (t) => on(t, { other_servers: true }, async () => {
  const { use, kept } = await keys.choose(BACKUP, { replaceExtensionKey: true });
  assert.deepEqual([use, kept.length], [{}, 2]);
}));

test('a missing or odd key is named and not used', (t) => on(t, {}, async () => {
  assert.deepEqual((await keys.choose({})).missing, ['JWT_SECRET', 'EXTENSION_SIGNING_KEY']);
  const odd = await keys.choose({ JWT_SECRET: `${'x'.repeat(40)}\nNODE_ROLE=standby`, EXTENSION_SIGNING_KEY: { a: 1 } });
  assert.deepEqual([odd.use, odd.kept.length], [{}, 2]);
  assert.ok(!JSON.stringify(odd).includes('NODE_ROLE'));
}));

test('only the ticket shows how far it is, and the keys are gone afterwards', (t) => on(t, {}, async (sql) => {
  const look = () => {
    const file = fs.openSync(path.join(certs, 'restored-keys.json'));
    try { return { mode: fs.fstatSync(file).mode & 0o777, text: fs.readFileSync(file, 'utf8') }; } finally { fs.closeSync(file); }
  };
  for (const [outcome, expected] of [[{ done: true }, { state: 'done' }], [{ error: 'No' }, { state: 'failed', error: 'No' }]]) {
    const ticket = keys.begin(BACKUP);
    const file = look();
    assert.equal(file.mode, 0o600);
    assert.ok(!file.text.includes(ticket));
    assert.deepEqual(keys.plan(), BACKUP);
    assert.deepEqual(keys.status(ticket), { state: 'working' });
    for (const wrong of ['x', undefined, { a: 1 }]) assert.equal(keys.status(wrong), null);
    await keys.report({});
    assert.ok(keys.inProgress());
    await keys.report(outcome);
    assert.deepEqual([keys.status(ticket), keys.plan(), keys.inProgress()], [expected, null, false]);
    assert.ok(!/jjj|KKK/.test(look().text));
  }
  // Passwords may be scrambled again with the key that stays.
  assert.deepEqual(sql.map(([text, args]) => [text.slice(0, 6), args]), [['DELETE', ['scramble_next']]]);
}));

// --- The script ---
const SCRIPT = path.join(__dirname, '../../infrastructure/restored-keys/apply-restored-keys.sh');
const ENV = 'INTERNAL_SECRET=own\nJWT_SECRET=mine\nDB_PASSWORD=a b$c\nEXTENSION_SIGNING_KEY=mine\nAPP_URL=http://10.0.0.2\n';
async function run({ plan = BACKUP, broken = false, before } = {}) {
  const LAB = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-restore-'));
  const env = path.join(LAB, '.env');
  fs.mkdirSync(path.join(LAB, 'bin'));
  for (const name of ['docker', 'logger']) fs.writeFileSync(path.join(LAB, 'bin', name), '#!/bin/bash\necho "$*" >> "$LAB/commands"\n', { mode: 0o755 });
  fs.writeFileSync(env, ENV, { mode: 0o640 });
  before?.(LAB);
  const reports = [];
  const api = http.createServer((req, res) => {
    if (req.url === '/health') { // doesn't start with the new keys
      if (broken && !fs.readFileSync(env, 'utf8').includes('JWT_SECRET=mine')) res.statusCode = 500;
      return res.end();
    }
    if (req.headers['x-internal-secret'] !== 'own') { res.statusCode = 403; return res.end(); }
    if (req.method === 'GET') return res.end(JSON.stringify({ keys: plan }));
    let body = '';
    req.on('data', c => { body += c; }).on('end', () => { reports.push(JSON.parse(body)); res.end('{}'); });
  }).listen(0, '127.0.0.1');
  await new Promise(r => api.once('listening', r));
  const out = await new Promise(done => execFile('bash', [SCRIPT], { env: {
    ...process.env, LAB, PATH: `${LAB}/bin:${process.env.PATH}`, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', CLASSGUARD_PAUSE: '0.01',
    CLASSGUARD_DIR: LAB, CLASSGUARD_STATE_DIR: LAB, CLASSGUARD_API: `http://127.0.0.1:${api.address().port}` } }, (err, a, b) => done(a + b)));
  api.closeAllConnections(); api.close();
  const commands = fs.existsSync(path.join(LAB, 'commands')) ? fs.readFileSync(path.join(LAB, 'commands'), 'utf8') : '';
  const result = { env: fs.readFileSync(env, 'utf8'), mode: fs.statSync(env).mode & 0o777, left: fs.readdirSync(LAB).filter(f => f.startsWith('.env.')), commands, reports, out };
  fs.rmSync(LAB, { recursive: true });
  return result;
}
const AFTER = `INTERNAL_SECRET=own\nDB_PASSWORD=a b$c\nAPP_URL=http://10.0.0.2\nEXTENSION_SIGNING_KEY=${BACKUP.EXTENSION_SIGNING_KEY}\nJWT_SECRET=${BACKUP.JWT_SECRET}\n`;

test('the script does nothing without a restore', async () => {
  const got = await run({ plan: null });
  assert.deepEqual([got.env, got.commands, got.left], [ENV, '', []]);
});

test('the script writes the keys and restarts, also after an interruption', async () => {
  const halfway = (LAB) => { fs.copyFileSync(path.join(LAB, '.env'), path.join(LAB, '.env.before-restore')); fs.writeFileSync(path.join(LAB, '.env'), AFTER); };
  for (const before of [undefined, halfway]) {
    const got = await run({ before });
    assert.deepEqual([got.env, got.mode, got.left, got.reports], [AFTER, 0o640, [], [{ done: true }]]);
    assert.match(got.commands, /force-recreate api[^]*extension-builder/);
    assert.ok(!/jjj|KKK/.test(got.commands + got.out));
  }
});

test('without new keys it only restarts', async () => {
  const got = await run({ plan: {} });
  assert.deepEqual([got.env, got.reports], [ENV, [{ done: true }]]);
});

test('the script puts the old keys back when the API doesn\'t start', async () => {
  const got = await run({ broken: true });
  assert.deepEqual([got.env, got.mode, got.left], [ENV, 0o640, []]);
  assert.match(got.reports[0].error, /uses its own again/);
});
