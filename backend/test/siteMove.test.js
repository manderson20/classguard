process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const https  = require('node:https');
const forge  = require('node-forge');
const { pool } = require('../src/db');
const move = require('../src/services/siteMove');

const OLD = 'classguard.example.org', NEW = 'classhawk.example.org';

// A certificate for these names, signed by itself.
function certificate(...names) {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter  = new Date(Date.now() + 86_400_000);
  const subject = [{ name: 'commonName', value: names[0] }];
  cert.setSubject(subject);
  cert.setIssuer(subject);
  cert.setExtensions([{ name: 'basicConstraints', cA: true }, { name: 'subjectAltName', altNames: names.map(value => ({ type: 2, value })) }]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { cert: forge.pki.certificateToPem(cert), key: forge.pki.privateKeyToPem(keys.privateKey) };
}

let row = {};
mock.method(pool, 'query', async (sql) => {
  if (sql.includes('FROM tls_config')) return { rows: [row] };
  throw new Error(`unexpected query: ${sql}`);
});

test('a name is taken from whatever was typed', () => {
  assert.equal(move.cleanDomain(' ClassHawk.Example.org. '), NEW);
  assert.equal(move.cleanDomain(`https://${NEW}:8443/login?x=1`), NEW);
  for (const bad of ['', null, 'classhawk', '10.0.0.5', 'a b.example.org', `${NEW};`, 'x_y.example.org', '-a.example.org']) assert.equal(move.cleanDomain(bad), null, String(bad));
});

test('both names work during a move, and the certificate keeps its first name', () => {
  const before = { domain: OLD, move_from: OLD, move_to: NEW };
  const after  = { ...before, domain: NEW };
  assert.deepEqual(move.namesOf(before), [OLD, NEW]);
  assert.deepEqual(move.namesOf(after), [NEW, OLD]);
  assert.deepEqual(move.certNames(before), [OLD, NEW]);
  assert.deepEqual(move.certNames(after), [OLD, NEW]);
  assert.deepEqual(move.namesOf({ domain: NEW }), [NEW]);
  assert.deepEqual(move.certNames({ domain: null }), []);
});

test('the names in a certificate are read', () => {
  assert.deepEqual(move.certificateNames(certificate(OLD, NEW).cert).sort(), [OLD, NEW]);
  assert.deepEqual(move.certificateNames('nonsense'), []);
  assert.deepEqual(move.certificateNames(null), []);
});

test('the new name has to lead to where the old one does', () => {
  const inside = (old, next) => ({ where: 'inside', old, new: next });
  const outside = (old, next) => ({ where: 'outside', old, new: next });
  assert.equal(move.compareDns([inside(['10.0.0.1'], ['10.0.0.1']), outside(['198.51.100.1'], ['198.51.100.1'])]).ok, true);
  assert.equal(move.compareDns([inside(['10.0.0.1'], ['10.0.0.1']), outside(['198.51.100.1'], [])]).ok, false);
  assert.equal(move.compareDns([inside(['10.0.0.1'], ['10.0.0.9'])]).ok, false);
  // Only inside the school, as before. And a public DNS server that didn't answer.
  assert.equal(move.compareDns([inside(['10.0.0.1'], ['10.0.0.1']), outside([], [])]).ok, true);
  assert.equal(move.compareDns([inside(['10.0.0.1'], ['10.0.0.1']), outside(null, null)]).ok, true);
  assert.equal(move.compareDns([outside(null, null)]).ok, false);
});

test('the old name is found in what someone typed, and not in longer names', () => {
  for (const value of [OLD, `${OLD}.`, OLD.toUpperCase(), `https://${OLD}/wpad.dat`, `10.0.0.1, ${OLD}`, `0 5 443 ${OLD}.`]) assert.ok(move.holdsName(value, OLD), value);
  for (const value of ['10.0.0.1', `my-${OLD}`, `www.${OLD}`, `${OLD}.net`, 'example.org', '', null]) assert.ok(!move.holdsName(value, OLD), String(value));
});

test('a request is counted for the device or person it came from', () => {
  const ask = (originalUrl, { body, user, origin } = {}) => move.callerOf({ originalUrl, body, user, get: () => origin });
  assert.deepEqual(ask('/api/v1/extension/heartbeat', { body: { device_id: 'abc-1' }, user: { userId: 'u1' } }), ['chromebook', 'abc-1']);
  assert.deepEqual(ask('/api/v1/extension/heartbeat', { body: {}, user: { userId: 'u1' } }), ['chrome', 'u1']);
  assert.deepEqual(ask('/api/v1/mac-app/check-in', { body: { serial_number: ' c02x ' } }), ['mac', 'C02X']);
  assert.deepEqual(ask('/api/v1/pc-app/check-in?x=1', { body: { serial_number: 'PF3' } }), ['pc', 'PF3']);
  assert.equal(ask('/api/v1/mac-app/check-in', { body: { serial_number: { a: 1 } } }), null);
  assert.deepEqual(ask('/api/v1/users', { user: { userId: 'u2', role: 'admin' } }), ['staff', 'u2']);
  assert.equal(ask('/api/v1/users', { user: { userId: 'u2', role: 'admin', impersonatedBy: 'u3' } }), null);
  assert.equal(ask('/api/v1/users', { user: { userId: 'u2', role: 'admin' }, origin: 'chrome-extension://x' }), null);
  assert.equal(ask('/api/v1/my-lesson', { user: { userId: 's1', role: 'student' } }), null);
  assert.equal(ask('/api/v1/auth/login'), null);
});

test('no switch without a certificate for the new name', async () => {
  row = { domain: OLD, move_from: OLD, move_to: NEW, cert_pem: certificate(OLD).cert };
  await assert.rejects(move.switchTo({ anyway: true }), /certificate for both/);
  row = { domain: OLD };
  await assert.rejects(move.switchTo(), /No change of address/);
  await assert.rejects(move.finish(), /No change of address/);
});

test('the old address stays until the switch, and a switch has to be undone before it is cancelled', async () => {
  row = { domain: OLD, move_from: OLD, move_to: NEW };
  await assert.rejects(move.finish(), /Switch to the new address first/);
  row = { ...row, domain: NEW, move_switched_at: new Date() };
  await assert.rejects(move.cancel(), /Go back to the old address first/);
});

test('ClassHawk knows itself at the new name, and no one else', async (t) => {
  const both = certificate(OLD, NEW);
  let own = true;
  const server = https.createServer(both, (req, res) => {
    res.statusCode = own && move.isToken(req.url.split('/').pop()) ? 200 : 404;
    res.end();
  });
  await new Promise(done => { server.listen(0, '127.0.0.1', done); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const options = { ca: both.cert, port: server.address().port, lookup: (name, o, done) => (o.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4)) };
  assert.deepEqual(await move.reach(NEW, options), { ok: true });
  assert.match((await move.reach('other.example.org', options)).error, /another name/);
  own = false;
  assert.match((await move.reach(NEW, options)).error, /Another server/);
  assert.equal(move.isToken('made-up'), false);
});
