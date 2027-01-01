// Pictures of screenshots reach the other server, and go into a backup file
// and back. Uses the migrated test database of CI.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
/* global FormData, Blob */
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shots-'));
process.env.SCREENSHOT_DIR = path.join(root, 'primary');
process.env.BACKUP_DIR = path.join(root, 'backups');
fs.mkdirSync(process.env.SCREENSHOT_DIR);

const { test, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const axios = require('axios');
const express = require('express');
const jwt = require('jsonwebtoken');
after(() => fs.rmSync(root, { recursive: true, force: true }));

test('screenshots are copied between servers, backed up and restored', { skip: !HAS_DB }, async () => {
  // Before the sign-in check is loaded. The connection itself is clusterLink.test.js.
  mock.method(require('../src/services/clusterLink'), 'whoCalls', async req =>
    ({ 'between-servers': 'cluster', 'this-server': 'local' })[req.headers['x-internal-secret']] || null);
  const { query } = require('../src/db');
  const copies = require('../src/services/screenshotCopies');
  const backup = require('../src/services/screenshotBackup');
  const tag = `shot${Date.now().toString(36)}`;
  const app = express();
  app.use(express.json());
  app.use('/api/v1/backup', require('../src/routes/backup'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  const apiUrl = `http://127.0.0.1:${server.address().port}`;
  const url = `${apiUrl}/api/v1/backup`;

  const user = async (name, role) => (await query(
    'INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, $3, $4) RETURNING id', [`${tag}-${name}`, `${name}-${tag}@s.example`, name, role])).rows[0].id;
  const student = await user('student', 'student');
  const boss = await user('boss', 'superadmin');
  const token = (id, role) => ({ Authorization: `Bearer ${jwt.sign({ userId: id, role }, process.env.JWT_SECRET, { expiresIn: '5m' })}` });
  const file = (where, name) => path.join(root, where, tag, name);
  const shot = async (name, trigger, bytes, more = {}) => {
    const picture = crypto.randomBytes(bytes);
    fs.mkdirSync(path.dirname(file('primary', name)), { recursive: true });
    fs.writeFileSync(file('primary', name), picture);
    const { rows: [{ id }] } = await query(
      `INSERT INTO screenshots (student_id, url, trigger, file_path, file_size, status, reviewed_by) VALUES ($1, 'https://example.org/', $2, $3, $4, $5, $6) RETURNING id`,
      [student, trigger, `${tag}/${name}`, bytes, more.status || 'new', more.by || null]);
    return { id, picture, name };
  };

  try {
    const flagged = await shot('a.png', 'content_violation', 300_000, { status: 'resolved', by: boss });
    const blocked = await shot('b.png', 'policy_block', 2000);
    const lost = await shot('c.png', 'manual', 100);
    fs.rmSync(file('primary', 'c.png'));

    // Only another server gets the files, not even a super admin.
    assert.equal((await fetch(`${url}/screenshot-files/${flagged.id}`)).status, 401);
    assert.equal((await fetch(`${url}/screenshot-files/${flagged.id}`, { headers: token(boss, 'superadmin') })).status, 403);
    assert.equal((await fetch(`${url}/screenshot-files/${flagged.id}`, { headers: { 'x-internal-secret': 'this-server' } })).status, 403);
    const internal = { 'x-internal-secret': 'between-servers' };
    assert.equal((await fetch(`${url}/screenshot-files/nonsense`, { headers: internal })).status, 404);

    // The other server copies what it can, and knows what is on no server.
    const other = path.join(root, 'standby');
    fs.mkdirSync(path.join(other, tag), { recursive: true });
    fs.writeFileSync(file('standby', 'a.png'), 'half a picture');
    const server2 = (base = apiUrl) => async () => [{
      request: ({ path: where, ...options }) => axios.request({ url: base + where, headers: internal, ...options }),
    }];
    const from = server2();
    copies.reset();
    assert.equal(await copies.status(), null);
    await copies.copyMissing({ dir: other, from: async () => [] });
    assert.match((await copies.status()).problem, /No other server/);
    await copies.copyMissing({ dir: other, from: server2(`${apiUrl}/old`) });
    assert.match((await copies.status()).problem, /older version/);
    copies.reset();
    await copies.copyMissing({ dir: other, from });
    for (const s of [flagged, blocked]) assert.ok(fs.readFileSync(file('standby', s.name)).equals(s.picture));
    const now = await copies.status();
    assert.equal(now.missing, 0);
    assert.equal(now.problem, null);
    assert.ok(now.gone >= 1);

    // Deleted on one server, gone from all. Unknown files stay.
    const removed = await shot('d.png', 'manual', 50);
    await copies.copyMissing({ dir: other, from });
    assert.ok(fs.existsSync(file('standby', 'd.png')));
    fs.writeFileSync(file('standby', 'unknown.png'), 'x');
    await query('DELETE FROM screenshots WHERE id = $1', [removed.id]);
    for (const dir of [other, process.env.SCREENSHOT_DIR]) await copies.copyMissing({ dir, from });
    for (const where of ['primary', 'standby']) assert.ok(!fs.existsSync(file(where, 'd.png')), where);
    assert.ok(fs.existsSync(file('standby', 'unknown.png')));
    assert.ok(fs.existsSync(file('standby', 'a.png')));

    // The numbers a standby reports, and when they count as behind.
    await query(`INSERT INTO nodes (node_id, hostname, ip, role, ha_role, last_seen, is_active) VALUES ($1, $1, '0.0.0.0', 'all', 'standby', NOW(), true)`, [tag]);
    const before = await copies.behind();
    await copies.noteStatus(tag, { total: 5, missing: 3, gone: 1, problem: 'Something' });
    assert.equal(await copies.behind(), before || 0);
    await query(`UPDATE screenshot_copies SET missing_since = NOW() - INTERVAL '2 hours' WHERE node_id = $1`, [tag]);
    await copies.noteStatus(tag, { total: 5, missing: 2, gone: 1 });
    assert.equal(await copies.behind(), (before || 0) + 2);
    const listed = (await require('../src/services/restorePoints').copies()).find(s => s.node_id === tag);
    assert.deepEqual(listed.screenshots, { total: 5, missing: 2, gone: 1, problem: null });

    // Backup: with the safety picture, without the blocked page nobody looked at.
    const mine = async function* mine() {
      const { rows } = await query(
        `SELECT s.*, u.email AS student_email FROM screenshots s JOIN users u ON u.id = s.student_id
         WHERE s.student_id = $1 AND (s.trigger <> 'policy_block' OR s.status <> 'new')`, [student]);
      yield* rows;
    };
    const made = await backup.create('a long passphrase', process.env.BACKUP_DIR, { screenshots: mine });
    assert.deepEqual([made.pictures, made.missing], [1, 1]);
    const saved = path.join(process.env.BACKUP_DIR, made.name);
    assert.ok(!fs.readFileSync(saved).includes('example.org'));
    assert.equal(await backup.create('a long passphrase', path.join(root, 'empty'), { screenshots: async function* none() {} }), null);
    assert.deepEqual(fs.readdirSync(path.join(root, 'empty')), []);

    const restore = async (bytes, passphrase, who = token(boss, 'superadmin')) => {
      const form = new FormData();
      form.append('file', new Blob([bytes]), 'x.cgshots');
      form.append('passphrase', passphrase);
      const res = await fetch(`${url}/screenshots/restore`, { method: 'POST', headers: who, body: form });
      return { status: res.status, body: await res.json() };
    };
    const good = fs.readFileSync(saved);
    await query('DELETE FROM screenshots WHERE id = $1', [flagged.id]);
    fs.rmSync(file('primary', 'a.png'));
    assert.equal((await restore(good, 'a long passphrase', token(student, 'student'))).status, 403);
    assert.match((await restore(good, 'wrong passphrase')).body.error, /Wrong passphrase/);
    assert.match((await restore(Buffer.from('hello'), 'x')).body.error, /isn't a ClassGuard/);
    const changed = Buffer.from(good);
    changed[good.length - 100] ^= 1;
    assert.match((await restore(changed, 'a long passphrase')).body.error, /damaged/);
    assert.ok(!fs.existsSync(file('primary', 'a.png')), 'nothing is written from a damaged file');

    assert.deepEqual((await restore(good, 'a long passphrase')).body, { restored: 1, already_there: 0, no_student: 0 });
    assert.ok(fs.readFileSync(file('primary', 'a.png')).equals(flagged.picture));
    const { rows: [row] } = await query('SELECT status, reviewed_by, student_id FROM screenshots WHERE id = $1', [flagged.id]);
    assert.deepEqual(row, { status: 'resolved', reviewed_by: boss, student_id: student });
    assert.deepEqual((await restore(good, 'a long passphrase')).body, { restored: 0, already_there: 1, no_student: 0 });
    await query('DELETE FROM users WHERE id = $1', [student]);
    assert.deepEqual((await restore(good, 'a long passphrase')).body, { restored: 0, already_there: 0, no_student: 1 });
    await new Promise(done => setTimeout(done, 100));
    assert.deepEqual(fs.readdirSync(process.env.BACKUP_DIR), [made.name], 'uploads are removed');
    assert.ok(lost);
  } finally {
    server.close();
    await query('DELETE FROM screenshot_copies WHERE node_id = $1', [tag]);
    await query('DELETE FROM nodes WHERE node_id = $1', [tag]);
    await query('DELETE FROM users WHERE email LIKE $1', [`%-${tag}@s.example`]);
    await query('DELETE FROM screenshot_deletions WHERE file_path LIKE $1', [`${tag}/%`]);
  }
});
