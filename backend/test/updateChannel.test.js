// Choosing between stable and development versions, through the real API and
// database, with a stand-in for GitHub. What the host does with the choice is
// covered by infrastructure/update-watcher/test.sh.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.INTERNAL_SECRET = 'test-internal';
process.env.DB_WATCHDOG = 'off';

const { isNewer } = require('../src/services/updateChannel');
const { version } = require('../package.json');
const axios = require('axios');

const github = { main: version, dev: '999.1.0' };
const node = `t${Date.now()}`;
let pool, server, base, jwt, config, person, realGet;

const call = async (method, path, body, headers = { 'x-internal-secret': 'test-internal' }) => {
  const res = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

// The other test files run at the same time in the same database, and for a
// moment they have updates and restores waiting too.
async function choose(channel) {
  let res;
  for (let i = 0; i < 40; i++) {
    res = await call('PUT', '/update-channel', { channel });
    if (res.status !== 409) break;
    await new Promise(done => setTimeout(done, 250));
  }
  assert.equal(res.status, 200, res.body.error);
}

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  jwt = require('jsonwebtoken');
  config = require('../src/config');
  realGet = axios.get;
  axios.get = async (url) => {
    const [, file, branch] = url.match(/contents\/(.+)\?ref=(.+)$/);
    if (!github[branch]) throw Object.assign(new Error('Not found'), { response: { status: 404 } });
    return { data: file === 'VERSION' ? `${github[branch]}\n` : `# Changelog\n\n## [${github[branch]}]\n\n- News\n\n## [0.0.1]\n` };
  };
  await pool.query(`DELETE FROM settings WHERE key = 'update_channel'`);
  await pool.query(`INSERT INTO nodes (node_id, hostname, ip) VALUES ($1::text, $1::text, '10.0.0.1')`, [node]);
  ({ rows: [person] } = await pool.query(
    `INSERT INTO users (email, full_name, role) VALUES ($1, 'Admin Test', 'admin') RETURNING id, email, role`, [`${node}@example.test`]));
  const app = require('express')();
  app.use(require('express').json());
  app.use('/ha', require('../src/routes/ha'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}/ha`;
});

after(async () => {
  if (!HAS_DB) return;
  axios.get = realGet;
  server.close();
  await pool.query(`DELETE FROM settings WHERE key = 'update_channel'`);
  await pool.query(`DELETE FROM audit_log WHERE action = 'update_channel'`);
  await pool.query('DELETE FROM update_schedule WHERE node_id = $1', [node]);
  await pool.query('DELETE FROM nodes WHERE node_id = $1', [node]);
  await pool.query('UPDATE users SET is_active = false WHERE id = $1', [person.id]);
  await pool.end();
});

test('compares versions by number', () => {
  assert.ok(isNewer('0.10.0', '0.9.9'));
  assert.ok(isNewer('1.0.0', '0.99.0'));
  assert.ok(!isNewer('0.9.0', '0.10.0'));
  assert.ok(!isNewer('0.45.0', '0.45.0'));
  assert.ok(isNewer('0.51.0', '0.51.0-dev.10'), 'the final version replaces its development versions');
  assert.ok(isNewer('0.51.0-dev.10', '0.51.0-dev.9'));
  assert.ok(isNewer('0.51.0-dev.1', '0.50.3'));
  assert.ok(!isNewer('0.51.0-dev.1', '0.51.0'));
});

test('servers follow stable until someone chooses development', options, async () => {
  assert.equal((await call('GET', '/update-channel')).body.channel, 'stable');
  let { body } = await call('GET', '/check-update');
  assert.deepEqual([body.channel, body.update_available, body.installed_is_newer], ['stable', false, false]);

  await choose('development');
  ({ body } = await call('GET', '/check-update'));
  assert.deepEqual([body.channel, body.latest_version, body.update_available], ['development', '999.1.0', true]);
  assert.deepEqual(body.changes.map(c => [c.version, c.notes]), [['999.1.0', '- News']]);
});

test('an older version is not offered as an update', options, async () => {
  github.main = '0.0.1';
  await choose('stable');
  const { body } = await call('GET', '/check-update');
  assert.deepEqual([body.update_available, body.installed_is_newer, body.changes], [false, true, []]);
});

test('refuses a channel that does not exist, and a change during an update', options, async () => {
  assert.equal((await call('PUT', '/update-channel', { channel: 'constructor' })).status, 400);
  delete github.dev;
  assert.equal((await call('PUT', '/update-channel', { channel: 'development' })).status, 502);
  github.dev = '999.1.0';
  await pool.query(`INSERT INTO update_schedule (node_id, target_version, scheduled_at) VALUES ($1, '9.9.9', NOW() + INTERVAL '1 day')`, [node]);
  assert.equal((await call('PUT', '/update-channel', { channel: 'development' })).status, 409);
  assert.equal((await call('GET', '/update-channel')).body.channel, 'stable');
});

test('an admin sees the choice but cannot change it', options, async () => {
  const headers = { authorization: `Bearer ${jwt.sign({ userId: person.id, email: person.email, role: 'admin' }, config.jwt.secret)}` };
  assert.equal((await call('GET', '/update-channel', null, headers)).status, 200);
  assert.equal((await call('PUT', '/update-channel', { channel: 'development' }, headers)).status, 403);
  assert.equal((await call('PUT', '/update-channel-for', { channel: 'development' }, headers)).status, 403);
});

test('finds the repository under its earlier name', options, async () => {
  const standIn = axios.get;
  axios.get = async (url, opts) => {
    if (url.includes('/classhawk/')) throw Object.assign(new Error('Not found'), { response: { status: 404 } });
    return standIn(url, opts);
  };
  github.main = '999.0.0';
  const { body } = await call('GET', '/check-update');
  axios.get = standIn;
  assert.deepEqual([body.latest_version, body.update_available], ['999.0.0', true]);
});
