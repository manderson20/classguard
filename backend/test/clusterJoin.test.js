// Joining a cluster: what the API hands to the script, and that the script leaves
// the server as it was when anything goes wrong. Docker is imitated: a volume is a
// folder.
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
const certs = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-name-'));
process.env.TLS_CERT_DIR = certs;
const clusterJoin = require('../src/services/clusterJoin');

const SECRETS = { jwtSecret: 'j'.repeat(64), extensionSigningKey: 'K'.repeat(2000),
  replication: { host: '10.0.0.1', password: 'copyPassword12345', slot: 'cg_two', appDbPassword: 'primaryDbPassword' } };

test('a plan with anything odd in it is refused', () => {
  assert.equal(clusterJoin.makePlan(SECRETS, 'two').host, '10.0.0.1');
  assert.equal(clusterJoin.makePlan({ ...SECRETS, extensionSigningKey: null }, 'two').extensionKey, '');
  assert.throws(() => clusterJoin.makePlan({ ...SECRETS, jwtSecret: 'x\nNODE_ROLE=primary'.padEnd(40) }, 'two'), /jwtSecret/);
  assert.throws(() => clusterJoin.makePlan(SECRETS, 'two; reboot'), /nodeId/);
  for (const [name, value] of [['host', '10.0.0.1 -h x'], ['password', "a'b"], ['slot', '$(id)'], ['appDbPassword', undefined]]) {
    assert.throws(() => clusterJoin.makePlan({ ...SECRETS, replication: { ...SECRETS.replication, [name]: value } }, 'two'));
  }
});

test('the page sees how far it is, never the secrets', () => {
  assert.deepEqual(clusterJoin.status(), { state: 'none' });
  clusterJoin.begin(SECRETS, 'two');
  clusterJoin.report({ step: 'copying' });
  clusterJoin.report({ step: 'nonsense' });
  assert.equal(clusterJoin.status().step, 'copying');
  assert.ok(!JSON.stringify(clusterJoin.status()).includes('Password'));
  clusterJoin.report({ error: 'No room' });
  assert.deepEqual([clusterJoin.status(), clusterJoin.inProgress(), clusterJoin.plan()], [{ state: 'failed', error: 'No room' }, false, null]);
});

test('nginx only gets a real domain name', () => {
  const { writeServerName } = require('../src/services/acmeTls');
  const file = path.join(certs, 'server-name.conf');
  writeServerName('Filter.Example.org');
  assert.equal(fs.readFileSync(file, 'utf8'), 'server_name filter.example.org;\n');
  for (const bad of ['x; include /etc/passwd', 'a.org;\nlisten 81', '*.example.org', 'localhost', null]) {
    writeServerName(bad);
    assert.equal(fs.readFileSync(file, 'utf8'), '');
  }
});

// --- The script ---
const SCRIPT = path.join(__dirname, '../../infrastructure/cluster-join/join-cluster.sh');
const DOCKER = `#!/bin/bash
echo "$*" >> "$LAB/commands"
V="$LAB/volumes"
case "$*" in
  "volume inspect"*) echo "$V/\${@: -1}"; [ -d "$V/\${@: -1}" ] ;;
  "volume create"*)  mkdir -p "$V/$3" ;;
  "volume rm"*)      shift 2; for v; do rm -rf "$V/$v"; done ;;
  *pg_isready*)      [ "$BREAK" != unreachable ] ;;
  *pg_basebackup*)   echo "$PGPASSWORD" > "$LAB/password"; echo primary > "$V/classguard_postgres-joining/PG_VERSION"
                     [ "$BREAK" != copy ] || { echo "no space left" >&2; exit 1; } ;;
  "compose config"*) echo timescale/timescaledb:x ;;
  "compose up"*)     grep -q NODE_ROLE=standby .env && [ "$BREAK" = start ] && exit 1; exit 0 ;;
  *wal_receiver*)    [ "$BREAK" = follow ] || echo streaming ;;
esac
`;
const ENV = 'INTERNAL_SECRET=own\nNODE_ROLE=primary\nRUN_CRON_JOBS=true\nNODE_ID=one\nJWT_SECRET=mine\nDB_PASSWORD=mine\nDATABASE_URL=mine\nAPP_URL=http://10.0.0.2\n';
async function run({ plan = clusterJoin.makePlan(SECRETS, 'two'), BREAK = '', before = () => {} } = {}) {
  const LAB = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-join-'));
  const own = path.join(LAB, 'volumes/classguard_postgres-data');
  fs.mkdirSync(own, { recursive: true });
  fs.mkdirSync(path.join(LAB, 'bin'));
  fs.writeFileSync(path.join(LAB, 'bin/docker'), DOCKER, { mode: 0o755 });
  fs.writeFileSync(path.join(LAB, 'bin/logger'), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(own, 'PG_VERSION'), 'own\n');
  fs.writeFileSync(path.join(own, '.hidden'), 'own\n');
  fs.writeFileSync(path.join(LAB, '.env'), ENV, { mode: 0o600 });
  before(LAB);
  const reports = [];
  const api = http.createServer((req, res) => {
    if (req.url === '/health') return res.end('ok');
    if (req.headers['x-internal-secret'] !== 'own') { res.statusCode = 403; return res.end(); }
    if (req.method === 'GET') return res.end(JSON.stringify({ plan }));
    let body = '';
    req.on('data', c => { body += c; }).on('end', () => { reports.push(JSON.parse(body)); res.end('{}'); });
  }).listen(0, '127.0.0.1');
  await new Promise(r => api.once('listening', r));
  const out = await new Promise(done => execFile('bash', [SCRIPT], { env: {
    ...process.env, LAB, BREAK, PATH: `${LAB}/bin:${process.env.PATH}`, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', CLASSGUARD_JOIN_PAUSE: '0.01',
    CLASSGUARD_DIR: LAB, CLASSGUARD_STATE_DIR: LAB, CLASSGUARD_API: `http://127.0.0.1:${api.address().port}` } }, (err, a, b) => done(a + b)));
  api.closeAllConnections(); api.close();
  const read = f => (fs.existsSync(path.join(LAB, f)) ? fs.readFileSync(path.join(LAB, f), 'utf8') : '');
  const result = { env: read('.env'), data: read('volumes/classguard_postgres-data/PG_VERSION'), hidden: read('volumes/classguard_postgres-data/.hidden'),
    volumes: fs.readdirSync(path.join(LAB, 'volumes')), left: fs.readdirSync(LAB).filter(f => f.startsWith('.env') && f !== '.env'),
    mode: fs.statSync(path.join(LAB, '.env')).mode & 0o777, commands: read('commands'), password: read('password'), reports, out };
  fs.rmSync(LAB, { recursive: true });
  return result;
}

test('the script does nothing while nobody asked for it', async () => {
  const got = await run({ plan: null });
  assert.deepEqual([got.env, got.commands, got.reports], [ENV, '', []]);
});

test('the script turns the server into a standby', async () => {
  const got = await run();
  assert.equal(got.data, 'primary\n');
  assert.equal(got.hidden, '');
  const env = Object.fromEntries(got.env.trim().split('\n').map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  assert.deepEqual(env, { INTERNAL_SECRET: 'own', APP_URL: 'http://10.0.0.2', NODE_ROLE: 'standby', RUN_CRON_JOBS: 'false', NODE_ID: 'two',
    JWT_SECRET: SECRETS.jwtSecret, DB_PASSWORD: 'primaryDbPassword', EXTENSION_SIGNING_KEY: SECRETS.extensionSigningKey,
    DATABASE_URL: 'postgresql://classguard:primaryDbPassword@postgres:5432/classguard' });
  assert.equal(got.mode, 0o600);
  assert.deepEqual([got.left, got.volumes], [[], ['classguard_postgres-data']]);
  assert.deepEqual(got.reports.map(r => r.step), ['connecting', 'copying', 'switching']);
  assert.match(got.commands, /compose up -d postgres redis api dns frontend kea extension-builder/);
  assert.equal(got.password, 'copyPassword12345\n');
  for (const secret of ['copyPassword12345', 'primaryDbPassword', SECRETS.jwtSecret, 'KKKK']) assert.ok(!(got.commands + got.out).includes(secret));
});

test('the script leaves the server as it was when something goes wrong', async () => {
  const halfway = (LAB) => { // switched off after the exchange
    const volumes = path.join(LAB, 'volumes');
    fs.renameSync(path.join(volumes, 'classguard_postgres-data'), path.join(volumes, 'classguard_postgres-before-join'));
    fs.mkdirSync(path.join(volumes, 'classguard_postgres-data'));
    fs.writeFileSync(path.join(volumes, 'classguard_postgres-data/PG_VERSION'), 'primary\n');
    fs.renameSync(path.join(LAB, '.env'), path.join(LAB, '.env.before-join'));
    fs.writeFileSync(path.join(LAB, '.env'), ENV.replace('NODE_ROLE=primary', 'NODE_ROLE=standby'));
  };
  for (const [given, error, stopped] of [
    [{ BREAK: 'unreachable' }, /doesn't answer on port 5432/, false],
    [{ BREAK: 'copy' }, /no space left/, false],
    [{ BREAK: 'start' }, /didn't start/, true],
    [{ BREAK: 'follow' }, /doesn't follow/, true],
    [{ before: halfway }, /interrupted/, true],
    [{ before: (LAB) => { halfway(LAB); fs.rmSync(path.join(LAB, 'volumes/classguard_postgres-data'), { recursive: true }); } }, /interrupted/, true],
  ]) {
    const got = await run(given);
    assert.deepEqual([got.env, got.data, got.hidden, got.left, got.volumes], [ENV, 'own\n', 'own\n', [], ['classguard_postgres-data']], String(error));
    assert.match(got.reports.at(-1).error, error);
    assert.equal(got.commands.includes('compose down'), stopped);
  }
});
