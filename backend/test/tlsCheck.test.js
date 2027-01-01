// Certificates of OneRoster and network controllers.
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const tls = require('tls');
const { execFileSync } = require('child_process');
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const db = require('../src/db');
const saved = [];
mock.method(db, 'query', async (sql, args) => { saved.push([sql, args]); return { rows: [] }; });
const { certificateHolds, settle, explain } = require('../src/services/tlsCheck');
const oneRoster = require('../src/services/oneRoster');

test('a certificate is checked, and the check stays on once it holds', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cert-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost',
    '-keyout', `${dir}/key`, '-out', `${dir}/cert`], { stdio: 'ignore' });
  const cert = fs.readFileSync(`${dir}/cert`);
  let asked = 0;
  const server = https.createServer({ key: fs.readFileSync(`${dir}/key`), cert }, (req, res) => { asked += 1; res.end('{"access_token":"t","orgs":[]}'); });
  await new Promise(done => server.listen(0, 'localhost', done));
  const address = `https://localhost:${server.address().port}`;
  const controller = { id: 'c1', base_url: address, extra_config: { mode: 'controller' } };
  try {
    assert.equal(await certificateHolds(address), false, 'made by itself');
    assert.equal(await settle(controller), controller, 'works as before');
    assert.equal(saved.length, 0);

    const source = { id: 's1', base_url: address, client_id: 'i', client_secret: 's', verify_ssl: true };
    await assert.rejects(oneRoster.testConnection(source), /certificate of this address can't be trusted.*turn off Check the certificate/);
    assert.equal(asked, 0, 'no password was sent');
    await oneRoster.testConnection({ ...source, id: 's2', verify_ssl: false });
    assert.ok(asked > 0);

    // The same server once its certificate counts as a real one.
    const connect = tls.connect;
    mock.method(tls, 'connect', (o, cb) => connect({ ...o, ca: cert }, cb));
    assert.equal(await certificateHolds(address), true);
    const now = await settle(controller);
    assert.deepEqual(now.extra_config, { mode: 'controller', verify_ssl: true });
    assert.deepEqual(saved[0][1], ['c1']);
    const never = { ...controller, extra_config: { verify_ssl: false } };
    assert.equal(await settle(never), never, 'a choice is never changed');
  } finally {
    server.close(); server.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(await certificateHolds(address), null, 'no answer says nothing');
  assert.equal(await certificateHolds('http://192.0.2.1'), null);
  assert.equal(await certificateHolds(null), null);
});

test('other errors keep their words', () => {
  assert.equal(explain(new Error('Request failed with status code 401'), 'x').message, 'Request failed with status code 401');
});
