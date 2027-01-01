// Copies each scheduled backup, and the screenshots made with it, to an SFTP
// server. The files are already encrypted with the backup passphrase.
//
// - Nothing is sent, not even the user name, until a super admin has accepted the
//   fingerprint of the server's key. Another key later on stops the copies.
// - A file gets its real name once all of it has arrived.
// - Old copies are deleted only if ClassGuard's own naming fits them.
// - Whatever is missing there is tried again every hour.
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const { promisify } = require('util');
const { Client, utils } = require('ssh2');
const { query } = require('../db');

const SETTING  = 'sftp_backup';
const STATE    = 'sftp_backup_state';
const PASSWORD = 'sftp_backup_password';
const KEY      = 'sftp_backup_key_secret';
const RETRY    = 60 * 60_000;
const PICTURES = 2;
const FILE_RE  = /^classguard-(backup|screenshots)-\d{8}T\d{6}Z\.(cgbk|cgshots)$/;
const PART_RE  = /^classguard-(backup|screenshots)-\d{8}T\d{6}Z\.(cgbk|cgshots)\.part$/;

const DEFAULTS = { on: false, host: '', port: 22, user: '', folder: 'classguard', keep: 30, sign_in: 'password', fingerprint: '', public_key: '', restored: false };

class Refused extends Error {}
class UnknownServer extends Error {
  constructor(fingerprint, changed) {
    super(changed
      ? 'The server answered with another key than the one you accepted. Check it under Backup & Restore'
      : 'Nobody has accepted the key of this server yet. Check it under Backup & Restore');
    Object.assign(this, { fingerprint, changed });
  }
}

const parse = (text) => { try { return JSON.parse(text) || {}; } catch { return {}; } };

async function load() {
  const { rows } = await query('SELECT key, value FROM settings WHERE key = ANY($1)', [[SETTING, STATE, PASSWORD, KEY]]);
  const s = Object.fromEntries(rows.map(r => [r.key, r.value]));
  return { ...DEFAULTS, ...parse(s[SETTING]), password: s[PASSWORD] || '', key: s[KEY] || '', state: parse(s[STATE]) };
}

const put = (key, value) => query(
  `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
  [key, typeof value === 'string' ? value : JSON.stringify(value)]);

const plain = (c) => Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, c[k]]));

// What the page shows. Neither the password nor the private key leaves the server.
async function status() {
  const c = await load();
  return { ...plain(c), password_set: !!c.password, state: c.state, sending: !!running };
}

const clean = (v) => typeof v === 'string' && ![...v].some(ch => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);

async function save(body = {}) {
  const c = await load();
  const next = { ...plain(c) };
  for (const k of ['host', 'user', 'folder']) {
    if (body[k] === undefined) continue;
    if (!clean(body[k]) || body[k].length > 255) throw new Refused(`That ${k === 'user' ? 'user name' : k} can't be used`);
    next[k] = body[k].trim();
  }
  if (body.port !== undefined) next.port = Number(body.port);
  if (body.keep !== undefined) next.keep = Number(body.keep);
  if (body.sign_in !== undefined) next.sign_in = body.sign_in;
  if (body.on !== undefined) next.on = body.on === true;

  if (next.host && !/^[A-Za-z0-9._:-]+$/.test(next.host)) throw new Refused('Enter only the name or address of the server, such as backup.example.org');
  if (!Number.isInteger(next.port) || next.port < 1 || next.port > 65535) throw new Refused('The port is a number from 1 to 65535');
  if (!Number.isInteger(next.keep) || next.keep < 0 || next.keep > 3650) throw new Refused('The number of backups to keep is between 0 and 3650');
  if (!['password', 'key'].includes(next.sign_in)) throw new Refused('Choose a password or a key');
  if (next.folder.split('/').includes('..')) throw new Refused("The folder can't contain ..");
  if (body.password !== undefined && body.password !== '' && (typeof body.password !== 'string' || body.password.length > 1024)) throw new Refused("That password can't be used");

  const password = body.password || c.password;
  // Another server has another key, and it isn't to get the old one's password.
  if (next.host !== c.host || next.port !== c.port) {
    next.fingerprint = '';
    if (next.sign_in === 'password' && c.password && !body.password) throw new Refused('This server is new, so enter its password again');
  }
  if (next.on && (!next.host || !next.user)) throw new Refused('Enter the server and the user name first');
  if (next.on && next.sign_in === 'password' && !password) throw new Refused('Enter the password first');

  if (next.on) next.restored = false;
  if (next.sign_in === 'key' && !c.key) {
    const pair = await promisify(utils.generateKeyPair)('ed25519', { comment: 'classguard-backup' });
    next.public_key = pair.public;
    await put(KEY, pair.private);
  }
  if (body.password) await put(PASSWORD, body.password);
  await put(SETTING, next);
  return status();
}

// The server the backup came from may still be running and sending to the same
// folder, and each would delete the other's copies. So an admin turns it on again.
async function offAfterRestore(client) {
  const { rows: [row] } = await client.query('SELECT value FROM settings WHERE key = $1', [SETTING]);
  const c = parse(row?.value);
  if (c.on) await client.query('UPDATE settings SET value = $1 WHERE key = $2', [JSON.stringify({ ...c, on: false, restored: true }), SETTING]);
}

function connect(c, trust = '') {
  return new Promise((resolve, reject) => {
    if (!c.host || !c.user) return reject(new Refused('Enter the server and the user name first'));
    const client = new Client();
    let problem = null;
    let seen = '';
    client.on('ready', () => resolve({ client, fingerprint: seen }));
    client.on('error', err => reject(problem || err));
    client.on('close', () => reject(problem || new Error('The server closed the connection')));
    client.connect({
      host: c.host, port: c.port, username: c.user, readyTimeout: 20_000, keepaliveInterval: 15_000, keepaliveCountMax: 4,
      ...(c.sign_in === 'key' ? { privateKey: c.key } : { password: c.password }),
      hostVerifier: (key) => {
        seen = `SHA256:${crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
        if (seen === (trust || c.fingerprint)) return true;
        problem = new UnknownServer(seen, !!c.fingerprint);
        return false;
      },
    });
  });
}

async function withSftp(c, trust, work) {
  const { client, fingerprint } = await connect(c, trust);
  // The connection can drop at any time. Calls that wait would never end then.
  let drop;
  const dropped = new Promise((_, reject) => { drop = reject; });
  dropped.catch(() => {});
  client.on('error', err => drop(err));
  client.on('close', () => drop(new Error('The connection to the server was lost')));
  try {
    return await Promise.race([dropped, (async () => {
      const raw = await promisify(client.sftp.bind(client))();
      const call = (name) => promisify(raw[name].bind(raw));
      const sftp = Object.fromEntries(['readdir', 'mkdir', 'stat', 'unlink', 'rename', 'fastPut', 'writeFile'].map(n => [n, call(n)]));
      return work(sftp, fingerprint);
    })()]);
  } finally {
    client.end();
  }
}

const at = (c, name) => (c.folder ? path.posix.join(c.folder, name) : name);

async function makeFolder(sftp, folder) {
  let so = folder.startsWith('/') ? '/' : '';
  for (const part of folder.split('/').filter(Boolean)) {
    so = path.posix.join(so, part);
    const there = await sftp.stat(so).catch(() => null);
    if (there?.isDirectory()) continue;
    // Some servers hide the folders above the one this account may use.
    await sftp.mkdir(so).catch(() => {});
  }
  if (!folder) return;
  const made = await sftp.stat(folder).catch(() => null);
  if (!made?.isDirectory()) throw new Error(`The folder ${folder} isn't there and couldn't be made`);
}

// Signs in, and tries writing and deleting. `trust` is the fingerprint an admin has just accepted.
async function check(trust) {
  const c = await load();
  try {
    await withSftp(c, trust, async (sftp) => {
      await makeFolder(sftp, c.folder);
      const test = at(c, `classguard-test-${crypto.randomBytes(4).toString('hex')}.txt`);
      await sftp.writeFile(test, 'ClassGuard tested this folder.\n');
      await sftp.unlink(test);
    });
  } catch (err) {
    if (err instanceof UnknownServer) return { ok: false, fingerprint: err.fingerprint, changed: err.changed };
    return { ok: false, error: explain(err) };
  }
  if (trust && trust !== c.fingerprint) {
    // Only for the server that was just tried, in case someone saved another one meanwhile.
    const now = await load();
    if (now.host === c.host && now.port === c.port) await put(SETTING, { ...plain(now), fingerprint: trust });
  }
  return { ok: true };
}

function explain(err) {
  if (err instanceof UnknownServer || err instanceof Refused) return err.message;
  if (err.level === 'client-authentication') return 'The server refused the sign-in. Check the user name and the password or key';
  if (err.level === 'client-timeout' || err.code === 'ETIMEDOUT') return "The server didn't answer in time";
  if (err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN') return "The server's name wasn't found";
  if (err.code === 'ECONNREFUSED') return 'Nothing answers on that port';
  if (['EPIPE', 'ECONNRESET'].includes(err.code)) return 'The connection to the server was lost';
  if (err.code === 3) return 'The account may not write or delete in that folder';
  return err.message || 'Unknown problem';
}

const newest = (names, kind, count) => names
  .filter(n => FILE_RE.test(n) && n.startsWith(`classguard-${kind}-`))
  .sort().reverse().slice(0, count);

function filesIn(dir) {
  try { return fs.readdirSync(dir); } catch { return []; } // no backup yet
}

async function sendFrom(dir) {
  const c = await load();
  if (!c.on) return null;
  const local = filesIn(dir);
  const keep = c.keep || Infinity;
  const wanted = [...newest(local, 'backup', keep), ...newest(local, 'screenshots', PICTURES)];
  if (!wanted.length) return null;

  const tried_at = new Date().toISOString();
  try {
    const sent = await withSftp(c, '', async (sftp) => {
      await makeFolder(sftp, c.folder);
      const there = new Map((await sftp.readdir(c.folder || '.')).map(f => [f.filename, f.attrs.size]));
      const done = [];
      for (const name of wanted) {
        const from = path.join(dir, name);
        const size = fs.statSync(from, { throwIfNoEntry: false })?.size;
        if (size === undefined || there.get(name) === size) continue;
        const part = at(c, `${name}.part`);
        await sftp.fastPut(from, part);
        const arrived = (await sftp.stat(part)).size;
        if (arrived !== size) throw new Error(`Only ${arrived} of ${size} bytes of ${name} arrived`);
        if (there.has(name)) await sftp.unlink(at(c, name));
        await sftp.rename(part, at(c, name));
        there.set(name, size);
        done.push(name);
      }
      const names = [...there.keys()];
      const old = [
        ...names.filter(n => PART_RE.test(n)),
        ...(c.keep ? drop(names, 'backup', c.keep) : []),
        ...drop(names, 'screenshots', PICTURES),
      ];
      for (const name of old) await sftp.unlink(at(c, name)).catch(err => { if (err.code !== 2) throw err; });
      return done;
    });
    if (sent.length) console.log(`[backup] sent to the SFTP server: ${sent.join(', ')}`);
    await put(STATE, { ok_at: new Date().toISOString(), tried_at, newest: wanted[0], files: wanted });
    return sent;
  } catch (err) {
    console.error('[backup] SFTP error:', err.message);
    await put(STATE, { ...c.state, tried_at, problem: explain(err) });
    return null;
  }
}

function drop(names, kind, count) {
  const kept = new Set(newest(names, kind, count));
  return newest(names, kind, Infinity).filter(n => !kept.has(n));
}

let running = null;
function send(dir) {
  running ||= sendFrom(dir).finally(() => { running = null; });
  return running;
}

// Every minute on the primary. Does something only when a file hasn't been sent.
async function maybeSend(dir, now = Date.now()) {
  if (running) return null;
  const c = await load();
  if (!c.on) return null;
  if (c.state.problem && now - Date.parse(c.state.tried_at) < RETRY) return null;
  const local = filesIn(dir);
  const sent = new Set(c.state.files || []);
  const missing = [...newest(local, 'backup', 1), ...newest(local, 'screenshots', 1)].some(n => !sent.has(n));
  return missing || c.state.problem ? send(dir) : null;
}

const failing = async () => { const c = await load(); return c.on ? !!c.state.problem : null; };

module.exports = { status, save, check, send, maybeSend, failing, offAfterRestore, explain, Refused, STATE };
