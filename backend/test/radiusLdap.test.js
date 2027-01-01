process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, mock, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const forge  = require('node-forge');
const { pool } = require('../src/db');
const ldap = require('../src/services/radiusLdap');

let settings = {};
mock.method(pool, 'query', async (sql, params) => {
  if (sql.startsWith('SELECT key, value FROM settings')) {
    return { rows: Object.entries(settings).map(([key, value]) => ({ key, value })) };
  }
  if (sql.startsWith('INSERT INTO settings')) { settings[params[0]] = params[1]; return { rows: [] }; }
  throw new Error(`unexpected query: ${sql}`);
});

function pair(days) {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.validity.notBefore = new Date();
  cert.validity.notAfter  = new Date(Date.now() + days * 86_400_000);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { cert: forge.pki.certificateToPem(cert), key: forge.pki.privateKeyToPem(keys.privateKey) };
}
const first  = pair(20);
const second = pair(900);

beforeEach(() => { settings = {}; ldap.invalidateSettingsCache(); });

test('a stored pair is encrypted and can be read on any server with the same key', async () => {
  await ldap.storeClientCert(first.cert, first.key);
  const stored = JSON.stringify(settings);
  assert.ok(!stored.includes('PRIVATE KEY') && !stored.includes(first.key.slice(40, 80)));
  assert.deepEqual(ldap.clientCert(await ldap.getLdapSettings()), first);
  const days = (await ldap.certExpiry() - Date.now()) / 86_400_000;
  assert.ok(days > 19 && days < 21);
});

test('a pair that is only in files is stored once, and never replaces a newer one', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ldap-'));
  fs.writeFileSync(path.join(dir, 'c'), first.cert);
  fs.writeFileSync(path.join(dir, 'k'), first.key);
  settings = { ldap_client_cert_path: path.join(dir, 'c'), ldap_client_key_path: path.join(dir, 'k') };
  assert.equal(await ldap.shareClientCert(), true);
  assert.equal(await ldap.shareClientCert(), false);

  await ldap.storeClientCert(second.cert, second.key);
  assert.equal(await ldap.shareClientCert(), false);
  assert.deepEqual(ldap.clientCert(await ldap.getLdapSettings()), second);

  // Restored from a server with another JWT_SECRET: the files are used again.
  settings.ldap_client_sealed = 'v1:AAAA';
  assert.equal(await ldap.shareClientCert(), true);
  assert.deepEqual(ldap.clientCert(await ldap.getLdapSettings()), first);
  fs.rmSync(dir, { recursive: true });
});

test('files that do not belong together are refused', () => {
  assert.equal(ldap.checkPair(first.cert, first.key), null);
  assert.match(ldap.checkPair(first.cert, second.key), /does not belong/);
  assert.match(ldap.checkPair('hello', first.key), /could not be read/);
});

test('without a certificate the sign-in is refused with a reason', async () => {
  settings = { ldap_base_dn: 'dc=example,dc=org' };
  const result = await ldap.authenticateUser('a@example.org', 'x');
  assert.equal(result.ok, false);
  assert.match(result.reason, /no certificate/);
});
