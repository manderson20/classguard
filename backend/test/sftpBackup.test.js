// Backups go to a real SFTP server here, a small one that keeps its files in a folder.
// Needs the migrated test database.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Server, utils } = require('ssh2');
const { query } = require('../src/db');
const sftpBackup = require('../src/services/sftpBackup');

const { STATUS_CODE, flagsToString } = utils.sftp;
const opts = { skip: !HAS_DB && 'no test database' };
const CLEAR = () => query("DELETE FROM settings WHERE key LIKE 'sftp_backup%'");

let root, local, server, port, signIns, allowWrites, publicKey;
const hostKey = () => utils.generateKeyPairSync('ed25519').private;

function start(key, at = 0) {
  server = new Server({ hostKeys: [key] }, (client) => {
    client.on('error', () => {});
    client.on('authentication', (ctx) => {
      if (ctx.method === 'none') return ctx.reject(['password', 'publickey']);
      signIns.push([ctx.method, ctx.username, ctx.password]);
      if (ctx.method === 'password' && ctx.password === 'right') return ctx.accept();
      if (ctx.method === 'publickey' && publicKey && ctx.key.data.equals(utils.parseKey(publicKey).getPublicSSH())) return ctx.accept();
      return ctx.reject();
    });
    client.on('ready', () => client.on('session', accept => accept().on('sftp', acc => serve(acc()))));
  });
  return new Promise(resolve => server.listen(at, '127.0.0.1', function listening() { port = this.address().port; resolve(); }));
}

function serve(sftp) {
  const real = p => path.join(root, path.posix.join('/', p));
  const open = new Map();
  let next = 0;
  const handle = (v) => { const h = Buffer.alloc(4); h.writeUInt32BE(next); open.set(next++, v); return h; };
  const of = h => open.get(h.readUInt32BE(0));
  const attempt = (id, work) => {
    try { work(); } catch (err) { sftp.status(id, err.code === 'ENOENT' ? STATUS_CODE.NO_SUCH_FILE : STATUS_CODE.FAILURE); }
  };
  const ok = id => sftp.status(id, STATUS_CODE.OK);
  const stat = (id, p) => attempt(id, () => { const s = fs.statSync(real(p)); sftp.attrs(id, { mode: s.mode, size: s.size, uid: 0, gid: 0, atime: 0, mtime: 0 }); });
  sftp.on('STAT', stat).on('LSTAT', stat)
    .on('MKDIR', (id, p) => attempt(id, () => { fs.mkdirSync(real(p)); ok(id); }))
    .on('REMOVE', (id, p) => attempt(id, () => { fs.unlinkSync(real(p)); ok(id); }))
    .on('RENAME', (id, a, b) => attempt(id, () => { fs.renameSync(real(a), real(b)); ok(id); }))
    .on('OPEN', (id, p, flags) => attempt(id, () => (allowWrites
      ? sftp.handle(id, handle({ fd: fs.openSync(real(p), flagsToString(flags)) }))
      : sftp.status(id, STATUS_CODE.PERMISSION_DENIED))))
    .on('WRITE', (id, h, offset, data) => attempt(id, () => { fs.writeSync(of(h).fd, data, 0, data.length, offset); ok(id); }))
    .on('FSETSTAT', ok).on('SETSTAT', ok)
    .on('OPENDIR', (id, p) => attempt(id, () => sftp.handle(id, handle({ names: fs.readdirSync(real(p)), p }))))
    .on('READDIR', (id, h) => {
      const dir = of(h);
      if (!dir.names?.length) return sftp.status(id, STATUS_CODE.EOF);
      sftp.name(id, dir.names.splice(0).map(n => ({ filename: n, longname: n, attrs: { mode: 0o100644, size: fs.statSync(path.join(real(dir.p), n)).size, uid: 0, gid: 0, atime: 0, mtime: 0 } })));
    })
    .on('CLOSE', (id, h) => { const f = of(h); if (f.fd) fs.closeSync(f.fd); ok(id); });
}

const backup = day => `classguard-backup-202701${String(day).padStart(2, '0')}T023000Z.cgbk`;
const shots  = day => `classguard-screenshots-202701${String(day).padStart(2, '0')}T023000Z.cgshots`;
const make = (...names) => names.forEach(n => fs.writeFileSync(path.join(local, n), Buffer.alloc(100_000, n)));
const remote = () => fs.readdirSync(path.join(root, 'backups', 'classguard')).sort();
const settings = (more) => sftpBackup.save({ on: true, host: '127.0.0.1', port, user: 'cg', folder: 'backups/classguard', password: 'right', keep: 2, ...more });
async function accept() {
  const { fingerprint } = await sftpBackup.check();
  assert.deepEqual(await sftpBackup.check(fingerprint), { ok: true });
  return fingerprint;
}

before(async () => { if (HAS_DB) await CLEAR(); });
beforeEach(async () => {
  if (!HAS_DB) return;
  server?.close();
  await CLEAR();
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-sftp-'));
  local = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-local-'));
  signIns = []; allowWrites = true; publicKey = null;
  await start(hostKey());
});
after(async () => { server?.close(); if (HAS_DB) await CLEAR(); });

test('nothing is sent before the key of the server is accepted', opts, async () => {
  await settings();
  make(backup(1));
  await sftpBackup.send(local);
  assert.match((await sftpBackup.status()).state.problem, /accepted/);
  const first = await sftpBackup.check();
  assert.match(first.fingerprint, /^SHA256:/);
  assert.equal(first.changed, false);
  assert.deepEqual(signIns, []);
  assert.equal((await sftpBackup.check('SHA256:other')).ok, false);
  assert.deepEqual(signIns, []);
  assert.deepEqual(await sftpBackup.check(first.fingerprint), { ok: true });
  assert.deepEqual(remote(), []);
});

test('backups arrive whole, and only old ones of ClassGuard are deleted', opts, async () => {
  await settings();
  await accept();
  make(backup(1), backup(2), backup(3), shots(3), 'notes.txt');
  const folder = path.join(root, 'backups', 'classguard');
  for (const n of [shots(1), shots(2), `${backup(1)}.part`, 'family.jpg', 'classguard-backup-old.cgbk']) fs.writeFileSync(path.join(folder, n), 'x');
  fs.writeFileSync(path.join(folder, backup(2)), 'cut off');
  await sftpBackup.send(local);
  assert.deepEqual(remote(), [backup(2), backup(3), shots(2), shots(3), 'classguard-backup-old.cgbk', 'family.jpg'].sort());
  for (const n of [backup(2), backup(3), shots(3)]) assert.ok(fs.readFileSync(path.join(folder, n)).equals(fs.readFileSync(path.join(local, n))));
  const { state } = await sftpBackup.status();
  assert.equal(state.newest, backup(3));
  assert.equal(state.problem, undefined);

  assert.equal(await sftpBackup.maybeSend(local), null);
  await sftpBackup.save({ keep: 0 });
  make(backup(4));
  assert.deepEqual(await sftpBackup.maybeSend(local), [backup(4), backup(1)]);
  assert.ok(remote().includes(backup(1)));
});

test('another key stops the copies, and the password stays here', opts, async () => {
  await settings();
  const old = await accept();
  await new Promise(resolve => server.close(resolve));
  await start(hostKey(), port);
  signIns = [];
  make(backup(1));
  await sftpBackup.send(local);
  assert.match((await sftpBackup.status()).state.problem, /another key/);
  assert.equal(await sftpBackup.failing(), true);
  const seen = await sftpBackup.check();
  assert.equal(seen.changed, true);
  assert.notEqual(seen.fingerprint, old);
  assert.deepEqual(signIns, []);
});

test('a problem is shown and tried again after an hour', opts, async () => {
  await settings();
  await accept();
  make(backup(1));
  allowWrites = false;
  await sftpBackup.send(local);
  assert.match((await sftpBackup.status()).state.problem, /may not write/);
  allowWrites = true;
  assert.equal(await sftpBackup.maybeSend(local), null);
  assert.deepEqual(await sftpBackup.maybeSend(local, Date.now() + 61 * 60_000), [backup(1)]);
  assert.equal(await sftpBackup.failing(), false);
  await sftpBackup.save({ password: 'wrong' });
  assert.match((await sftpBackup.check()).error, /refused the sign-in/);
});

test('signing in with the key that ClassGuard made', opts, async () => {
  const saved = await settings({ sign_in: 'key', password: '' });
  assert.match(saved.public_key, /^ssh-ed25519 /);
  publicKey = saved.public_key;
  await accept();
  assert.equal(signIns.at(-1)[0], 'publickey');
});

test('secrets stay on the server, and a new address needs its password', opts, async () => {
  await settings({ sign_in: 'key' });
  const shown = JSON.stringify(await sftpBackup.status());
  assert.ok(!shown.includes('right') && !shown.includes('PRIVATE'));
  await settings({ sign_in: 'password' });
  await accept();
  await assert.rejects(sftpBackup.save({ host: 'other.example.org' }), /password again/);
  assert.equal((await sftpBackup.save({ host: 'other.example.org', password: 'new' })).fingerprint, '');
  for (const bad of [{ port: 0 }, { host: 'a b' }, { folder: '../up' }, { folder: 'a\nb' }, { keep: -1 }, { sign_in: 'none' }]) {
    await assert.rejects(sftpBackup.save(bad), sftpBackup.Refused);
  }
});

test('a restored server sends nothing until someone turns it on', opts, async () => {
  await settings({ sign_in: 'password' });
  await accept();
  await sftpBackup.offAfterRestore({ query });
  make(backup(1));
  assert.equal(await sftpBackup.maybeSend(local), null);
  const shown = await sftpBackup.status();
  assert.deepEqual([shown.on, shown.restored, shown.user], [false, true, 'cg']);
  assert.equal((await sftpBackup.save({ on: true })).restored, false);
  assert.deepEqual(await sftpBackup.maybeSend(local), [backup(1)]);
});
