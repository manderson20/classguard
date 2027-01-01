// The key that signs the Chrome extension (EXTENSION_SIGNING_KEY in .env).
//
// The extension's ID comes from this key, and Chromebooks only update an
// extension with the same ID. So a cluster has one key forever, and every server
// needs it. Nobody has to handle it: infrastructure/extension-key/sync-extension-key.sh
// asks this server's API every minute, and writes down what it gets.
//
//  - A standby gets the key from the primary, over their encrypted connection. It
//    never makes one.
//  - A primary makes one only when it's certain that there has never been any: not
//    here, not on another server, and no extension was ever built. A server that
//    can't be asked could have it, so then the primary waits.
//  - A key that is there is never replaced.
//
// The database only holds the extension's ID, which is public.
const crypto = require('crypto');
const { promisify } = require('util');
const { pool } = require('../db');
const config = require('../config');
const clusterLink = require('./clusterLink');
const primaryNode = require('./primaryNode');
const replaced = require('./replaced');

const ID_SETTING = 'extension_key_id';

// Chrome's ID for a key: the start of the public key's SHA-256, with the letters a to p.
function idOf(key) {
  try {
    const der = crypto.createPublicKey(Buffer.from(key, 'base64').toString()).export({ type: 'spki', format: 'der' });
    const hex = crypto.createHash('sha256').update(der).digest('hex').slice(0, 32);
    return hex.replace(/./g, c => String.fromCharCode(97 + parseInt(c, 16)));
  } catch {
    return null;
  }
}

const ownKey = () => process.env.EXTENSION_SIGNING_KEY || null;
let cached = {};
// Null without a key, and 'unreadable' for one that can't sign anything.
function ownId() {
  const key = ownKey();
  if (!key) return null;
  if (cached.key !== key) cached = { key, id: idOf(key) || 'unreadable' };
  return cached.id;
}

const publicId = () => (ownId() === 'unreadable' ? null : ownId());

const recordedId = async () =>
  (await pool.query('SELECT value FROM settings WHERE key = $1', [ID_SETTING])).rows[0]?.value || null;

// With every heartbeat of the primary, whose key is the one that counts.
async function keepUp() {
  const id = publicId();
  if (!id) return;
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value WHERE settings.value IS DISTINCT FROM EXCLUDED.value`, [ID_SETTING, id]);
}

// Why this server has no key yet, for the High Availability page.
let waitingFor = null;
class Waiting extends Error {}

// Made once, and handed out again if the script couldn't write it down. Other
// servers only get it from .env, so never one that could still be lost.
let made = null;
async function make() {
  const { privateKey } = await promisify(crypto.generateKeyPair)('rsa', {
    modulusLength: 2048,
    publicKeyEncoding:  { type: 'spki',  format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return Buffer.from(privateKey).toString('base64');
}

async function fetchFrom(name, request) {
  const { data } = await request({ path: '/api/v1/ha/extension-key-for' }).catch(err => {
    throw new Waiting(err.response?.status === 404
      ? `${name} needs to be updated first.`
      : `${name} can't be asked for it right now.`);
  });
  if (!data?.key) throw new Waiting(`${name} doesn't have it yet.`);
  if (!idOf(data.key)) throw new Waiting(`The key on ${name} can't be read.`);
  return data.key;
}

async function fromPrimary() {
  const primary = await primaryNode.findPrimary();
  if (!primary || primary.nodeId === config.node.id) throw new Waiting('The primary server isn\'t known yet.');
  return fetchFrom(primary.nodeId, primary.request);
}

// builtId: the ID of an extension this server built before, if there is one.
async function asPrimary(builtId) {
  const state = replaced.getState();
  if (state === 'replaced') throw new Waiting('Another server is the primary now.');
  if (state !== 'current') throw Object.assign(new Waiting('This server is still asking the others which one is the primary.'), { soon: true });

  const wanted = await recordedId() || builtId || null;
  const { rows: others } = await pool.query(
    'SELECT node_id, hostname, api_url FROM nodes WHERE node_id IS NOT NULL AND node_id <> $1', [config.node.id]);
  const answers = await Promise.all(others.map(async (node) => {
    const id = await clusterLink.callServer(node, { path: '/api/v1/ha/link-check' }).then(({ data }) => data.extension_id, () => undefined);
    return { node, id };
  }));

  const having = answers.filter(a => a.id && a.id !== 'unreadable' && (!wanted || a.id === wanted));
  if (new Set(having.map(a => a.id)).size > 1) throw new Waiting('The other servers have different keys.');
  if (having.length) {
    const { node } = having[0];
    return fetchFrom(node.node_id, (options) => clusterLink.callServer(node, options));
  }
  const silent = answers.filter(a => a.id === undefined).map(a => a.node.node_id);
  if (silent.length) {
    throw new Waiting(`${silent.join(', ')} could have it, but can't be asked right now. Turn it on and update it, or remove it from the cluster.`);
  }
  if (wanted) throw new Waiting('The key this school\'s extension was made with is gone. Restore it from a backup.');
  if (answers.some(a => a.id)) throw new Waiting('The key on another server can\'t be read.');
  made ||= await make();
  return made;
}

// → { ready: true }, { key }, or { waiting, soon }
let busy = null;
function getMissing(builtId) {
  if (ownKey()) return Promise.resolve({ ready: true });
  busy ||= (async () => {
    try {
      const { rows: [{ copy }] } = await pool.query('SELECT pg_is_in_recovery() AS copy');
      const key = config.node.role === 'primary' && !copy ? await asPrimary(builtId) : await fromPrimary();
      waitingFor = null;
      return { key };
    } catch (err) {
      if (!(err instanceof Waiting)) throw err;
      waitingFor = err.message;
      return { waiting: err.message, soon: !!err.soon };
    }
  })().finally(() => { busy = null; });
  return busy;
}

// for the High Availability page. ids: node_id -> the ID of its key, null without one.
// → node_id -> { state: 'ok' | 'missing' | 'different' | 'unreadable', reason }
async function status(ids) {
  const wanted = config.node.role === 'primary' ? ownId() : await recordedId();
  const found = new Map();
  for (const [nodeId, id] of [...ids, [config.node.id, ownId()]]) {
    if (id === undefined) continue;
    const state = !id ? 'missing' : id === 'unreadable' ? id : wanted && id !== wanted ? 'different' : 'ok';
    found.set(nodeId, { state, ...(state === 'missing' && nodeId === config.node.id && waitingFor && { reason: waitingFor }) });
  }
  return found;
}

module.exports = { idOf, ownKey, ownId, publicId, keepUp, getMissing, status, ID_SETTING };
