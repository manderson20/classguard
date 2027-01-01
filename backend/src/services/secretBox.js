// Encrypts text before it goes into the database, so a copy of the database
// alone doesn't show it. The key comes from JWT_SECRET, which joined servers
// share, so any server in the cluster can read what another one wrote.
//
// Changing JWT_SECRET makes older text unreadable: open() then returns null
// and callers say so instead of failing.
const crypto = require('crypto');
const config = require('../config');

const PREFIX = 'v1:';
let cached = { secret: null, key: null };

const keyFrom = (secret) => Buffer.from(crypto.hkdfSync('sha256', secret, Buffer.alloc(0), 'classguard-stored-text-v1', 32));
function key() {
  const { secret } = config.jwt;
  if (!secret) throw new Error('JWT_SECRET is not set');
  if (cached.secret !== secret) cached = { secret, key: keyFrom(secret) };
  return cached.key;
}

function seal(text) {
  if (text === null || text === undefined) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

function open(sealed) {
  if (!sealed?.startsWith(PREFIX)) return null;
  try {
    const raw = Buffer.from(sealed.slice(PREFIX.length), 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// Passwords and keys that are scrambled and opened for the whole program at once
// (services/storedSecrets.js). They have a mark of their own, so that text which
// its own service opens, such as AI chats, is left to that service.
const MARK = 'cgs1:';
const lock = (text) => MARK + seal(text);
// Reads what the database returns. Empty when it was scrambled with another key, so
// that it counts as not filled in.
const unlock = (value) => (value?.startsWith(MARK) ? open(value.slice(MARK.length)) ?? '' : value);

// The same on two servers only if they can read each other's text. Says nothing
// about the key itself.
const fingerprint = (secret) => crypto.createHmac('sha256', secret ? keyFrom(secret) : key()).update('fingerprint').digest('hex').slice(0, 16);

module.exports = { seal, open, MARK, lock, unlock, fingerprint };
