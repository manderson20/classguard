#!/usr/bin/env node
// Makes a new key that signs the Chrome extension. You almost never need this:
// ClassGuard makes the key itself on a new install and gives it to every server
// of a cluster (backend/src/services/extensionKey.js).
//
// Only for when the key is gone from every server and every backup. A new key
// means a new extension ID. Chrome treats that as another extension, so every
// device needs the new ID from Google Admin.
//
//   docker compose run --rm extension-builder node scripts/generate-key.js
//
// Put the printed line in .env on the primary. Every other server that has no
// key gets it from there.
const crypto = require('crypto');
const ChromeExtension = require('crx');

const { privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding:  { type: 'spki',  format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const encoded = Buffer.from(privateKey).toString('base64');

async function printExtensionId() {
  const crx = new ChromeExtension({ privateKey });
  // generateAppId() needs a loaded+packed extension to derive this.publicKey;
  // a single throwaway manifest is enough, only the key material matters.
  const tmp = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'cg-keygen-'));
  require('fs').writeFileSync(tmp + '/manifest.json', JSON.stringify({ manifest_version: 3, name: 'x', version: '1.0.0' }));
  await crx.load(tmp);
  await crx.pack();
  return crx.generateAppId();
}

printExtensionId().then((extensionId) => {
  console.log('='.repeat(78));
  console.log('Generated a new extension signing key.');
  console.log('');
  console.log('Extension ID (will be permanent once this key is saved):');
  console.log('  ' + extensionId);
  console.log('');
  console.log('Add this EXACT line to .env on the primary server. Losing or regenerating');
  console.log('this key changes the extension ID and breaks auto-update for every');
  console.log('already-enrolled device.');
  console.log('');
  console.log('EXTENSION_SIGNING_KEY=' + encoded);
  console.log('='.repeat(78));
}).catch((err) => {
  console.error('Key generation failed:', err.message);
  process.exit(1);
});
