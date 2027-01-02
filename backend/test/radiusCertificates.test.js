process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const forge  = require('node-forge');
const { pool } = require('../src/db');
const certs = require('../src/services/radiusCertificates');
const { generateEapMod, generateFreeRadiusVirtualServer } = require('../src/services/keepalived');

const CHALLENGE = 'example-challenge';
const DEVICES = {
  GOOD000001: [{ id: 'a', status: 'approved', assigned_vlan: 20 }],
  BLOCKED001: [{ id: 'b', status: 'blocked' }],
  PENDING001: [{ id: 'c', status: 'pending' }],
};
let enabled = true;
let recorded = [];
mock.method(pool, 'query', async (sql, params) => {
  if (sql.includes('FROM radius_cert_config')) return { rows: [{ enabled, scep_challenge: CHALLENGE }] };
  if (sql.includes('FROM radius_devices')) return { rows: DEVICES[params[0]] || [] };
  if (sql.includes('INSERT INTO radius_cert_requests')) { recorded.push(params); return { rows: [] }; }
  throw new Error(`unexpected query: ${sql}`);
});

const keys = forge.pki.rsa.generateKeyPair(2048);

function request({ names = ['GOOD000001'], challenge = CHALLENGE, key = keys, tamper = false } = {}) {
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = key.publicKey;
  csr.setSubject(names.map(value => ({ name: 'commonName', value })));
  if (challenge !== null) csr.setAttributes([{ name: 'challengePassword', value: challenge }]);
  csr.sign(key.privateKey, forge.md.sha256.create());
  const der = Buffer.from(forge.asn1.toDer(forge.pki.certificationRequestToAsn1(csr)).getBytes(), 'binary');
  if (tamper) der[der.indexOf('GOOD000001')] ^= 1;
  return der;
}

const verify = (der) => { recorded = []; return certs.verifyRequest(der); };

test('an approved device with the right challenge gets a certificate', async () => {
  assert.equal(await verify(request({ names: ['good000001'] })), null);
  assert.deepEqual(recorded, [['GOOD000001', 'a', 'issued', null]]);
});

test('a wrong or missing challenge is refused and leaves no record', async () => {
  for (const challenge of ['nope', '', null]) {
    assert.equal(await verify(request({ challenge })), 'wrong challenge');
    assert.deepEqual(recorded, []);
  }
});

test('blocked, pending, unknown and unnamed devices are refused', async () => {
  assert.equal(await verify(request({ names: ['BLOCKED001'] })), 'device is blocked');
  assert.equal(await verify(request({ names: ['PENDING001'] })), 'device pending approval');
  assert.match(await verify(request({ names: ['OTHER'] })), /unknown device/);
  assert.match(await verify(request({ names: [] })), /no serial number/);
  assert.match(await verify(request({ names: ['GOOD000001', 'BLOCKED001'] })), /no serial number/);
  assert.match(await verify(request({ names: ['%SerialNumber%'] })), /MDM did not fill in/);
  assert.equal(recorded[0][2], 'refused');
});

test('weak keys, bad signatures and garbage are refused', async () => {
  assert.match(await verify(request({ key: forge.pki.rsa.generateKeyPair(1024) })), /2048 bits/);
  for (const der of [request({ tamper: true }), Buffer.from('hello'), Buffer.alloc(0), {}, undefined]) {
    assert.equal(await verify(der), 'not a valid certificate request');
  }
});

test('nothing is issued while it is turned off', async () => {
  enabled = false;
  assert.match(await verify(request()), /turned off/);
  enabled = true;
});

test('the Apple profile escapes its values and changes its IDs only with the CA', () => {
  const base = { ssid: 'Staff & <Guests>', serverNames: ['cg.example.org'], challenge: CHALLENGE, caCertPem: 'one' };
  const uuids = (xml) => xml.match(/[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}/g);
  const profile = certs.buildAppleProfile(base);
  assert.ok(profile.includes('<string>Staff &amp; &lt;Guests&gt;</string>'));
  assert.equal(profile.match(/<key>URL<\/key>\s*<string>([^<]*)<\/string>/)?.[1], 'https://cg.example.org/scep-wifi/');
  assert.equal(new Set(uuids(profile)).size, 3);
  assert.deepEqual(uuids(certs.buildAppleProfile({ ...base, ssid: 'New' })), uuids(profile));
  assert.notDeepEqual(uuids(certs.buildAppleProfile({ ...base, caCertPem: 'two' })), uuids(profile));
});

test('FreeRADIUS only accepts certificates when that is turned on', () => {
  assert.doesNotMatch(generateEapMod(), /wifi-ca\.crt/);
  assert.doesNotMatch(generateFreeRadiusVirtualServer('s'), /server check-eap-tls/);
  assert.match(generateEapMod({ certAuth: true }), /ca_file\s+= \$\{cadir\}\/wifi-ca\.crt/);
  assert.match(generateFreeRadiusVirtualServer('s', { certAuth: true }), /Auth-Type := Reject[\s\S]*rest_cert/);
});
