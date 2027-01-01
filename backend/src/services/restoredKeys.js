// The keys a restored backup brings: the values of .env that make this server the
// same one as before, for people who are signed in and for Chromebooks.
//
// The container can't change .env, so infrastructure/restored-keys/apply-restored-keys.sh
// on the server asks for them every minute, writes them down and restarts the API.
// Until then they wait in a file beside the other private keys. It has to outlast a
// restart: a power cut in between would otherwise lose them. Nothing here is logged.
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const { pool } = require('../db');
const config = require('../config');
const storedSecrets = require('./storedSecrets');

const FILE = path.join(path.resolve(process.env.TLS_CERT_DIR || '/app/certs'), 'restored-keys.json');

// What each key keeps working. A new one only needs a line here.
const KEYS = {
  JWT_SECRET:            { allowed: /^[\w.+/=-]{16,500}$/,         name: 'sign-in key' },
  EXTENSION_SIGNING_KEY: { allowed: /^[A-Za-z0-9+/=]{1000,6000}$/, name: 'Chrome extension key' },
};

const hash = (ticket) => crypto.createHash('sha256').update(String(ticket)).digest('hex');
const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return null; } };
function write(state) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(`${FILE}.new`, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(`${FILE}.new`, FILE);
}

// What could be lost by replacing this server's own keys.
async function own() {
  const { rows: [row] } = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM chrome_devices) AS extension_in_use,
            EXISTS (SELECT 1 FROM nodes WHERE node_id <> $1) AS other_servers`, [config.node.id]);
  return { ...row, extension_in_use: row.extension_in_use && !!process.env.EXTENSION_SIGNING_KEY };
}

// Which of the backup's keys to use, before anything is restored.
// → { use: { NAME: value }, kept: [{ name, why }], missing: [name] }
async function choose(fromBackup, { replaceExtensionKey = false } = {}) {
  const here = await own();
  const use = {}, kept = [], missing = [];
  for (const [key, { allowed, name }] of Object.entries(KEYS)) {
    const value = fromBackup[key];
    if (!value) missing.push(key);
    else if (value === process.env[key]) continue;
    else if (typeof value !== 'string' || !allowed.test(value)) kept.push({ key, why: `The ${name} in the backup can't be read.` });
    else if (here.other_servers) kept.push({ key, why: `The other servers in this cluster use this server's ${name}.` });
    else if (key === 'EXTENSION_SIGNING_KEY' && here.extension_in_use && !replaceExtensionKey) kept.push({ key, why: 'Chromebooks already use the extension of this server.' });
    else use[key] = value;
  }
  return { use, kept, missing };
}

// Once everything else is restored. The restart also clears what the API remembers
// from before. → a ticket to follow it with, because the account that restored is
// usually gone by now.
function begin(use) {
  const ticket = crypto.randomBytes(24).toString('hex');
  write({ ticket: hash(ticket), keys: use, started_at: new Date().toISOString() });
  return ticket;
}

const plan = () => read()?.keys || null;

async function report({ done, error }) {
  const state = read();
  if (!state?.keys || (!done && !error)) return;
  const { keys, ...rest } = state;
  // The old key stays, so nothing waits for the new one any more.
  if (error && keys.JWT_SECRET) await pool.query('DELETE FROM settings WHERE key = $1', [storedSecrets.NEXT]);
  write({ ...rest, ...(error ? { error: String(error).slice(0, 300) } : { done: true }) });
}

const inProgress = () => !!plan();

// Null for anyone without the ticket.
function status(ticket) {
  const state = read();
  if (!state || typeof ticket !== 'string' || state.ticket !== hash(ticket)) return null;
  return { state: state.error ? 'failed' : state.done ? 'done' : 'working', ...(state.error && { error: state.error }) };
}

module.exports = { KEYS, own, choose, begin, plan, inProgress, report, status };
