// Chrome knows an installed extension only by the ID that comes from the
// signing key. If a new version of the crx package worked it out differently,
// or packed something Chrome rejects, every device would stop updating.
const { test } = require('node:test');
const assert   = require('node:assert/strict');
const crypto   = require('crypto');
const fs       = require('fs');
const os       = require('os');
const path     = require('path');
const ChromeExtension = require('crx');

test('a signed package keeps the extension ID that belongs to its key', async (t) => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding:  { type: 'spki',  format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-crx-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'x', version: '1.2.3' }));

  // The same calls as scripts/lib/runBuild.js, which passes the key as a Buffer.
  const crx = new ChromeExtension({ privateKey: Buffer.from(privateKey), codebase: 'https://cg.example.org/x.crx' });
  await crx.load(dir);
  const file = await crx.pack();

  // Chrome's rule: the first 16 bytes of the key's SHA-256, in hex, with a-p for 0-f.
  const id = crypto.createHash('sha256').update(publicKey).digest('hex').slice(0, 32)
    .replace(/./g, c => String.fromCharCode(97 + parseInt(c, 16)));
  assert.equal(crx.generateAppId(), id);

  assert.equal(file.toString('latin1', 0, 4), 'Cr24');
  assert.equal(file.readUInt32LE(4), 3);
  const xml = crx.generateUpdateXML().toString();
  assert.ok(xml.includes(`appid='${id}'`) && xml.includes(`version='1.2.3'`), xml);
});
