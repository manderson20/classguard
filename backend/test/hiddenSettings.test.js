// Stored passwords only go to super admins, and a turned-off account can't renew
// its sign-in. Uses the test database of CI.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');

test('passwords in settings, renewing a sign-in, and what a backup holds', { skip: !HAS_DB }, async () => {
  const express = require('express');
  const jwt = require('jsonwebtoken');
  const { query } = require('../src/db');
  const config = require('../src/config');
  const { createBackup, parseHeader, openPayload } = require('../src/services/configBackup');
  const tag = `hide${Date.now().toString(36)}`;
  const person = async (name, role) => {
    const { rows: [u] } = await query('INSERT INTO users (google_id, email, role) VALUES ($1, $2, $3) RETURNING id, email, role', [`${tag}-${name}`, `${name}-${tag}@s.example`, role]);
    const token = jwt.sign({ userId: u.id, email: u.email, role }, config.jwt.secret);
    return { ...u, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } };
  };
  const [boss, admin, student] = [await person('boss', 'superadmin'), await person('admin', 'admin'), await person('student', 'student')];
  const server = express().use(express.json()).use('/settings', require('../src/routes/settings')).use('/auth', require('../src/routes/auth')).use('/classpulse', require('../src/routes/classpulse')).listen(0);
  const call = (who, method, path, body) => fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: who.headers, body: body && JSON.stringify(body) });
  const key = 'snipeit_client_secret'; // no other test uses it
  const { rows: [before] } = await query('SELECT value FROM settings WHERE key = $1', [key]);
  const stored = async () => (await query('SELECT value FROM settings WHERE key = $1', [key])).rows[0]?.value;
  try {
    assert.equal((await call(boss, 'PUT', '/settings', { [key]: 'real' })).status, 200);
    assert.equal((await (await call(boss, 'GET', '/settings')).json())[key], 'real');
    const seen = await call(admin, 'GET', '/settings');
    assert.equal(seen.status, 200); // the built-in Admin role may change settings
    {
      assert.equal((await seen.json())[key], '********');
      assert.equal((await call(admin, 'PUT', '/settings', { [key]: '********' })).status, 200);
      assert.equal(await stored(), 'real');
      assert.equal((await call(admin, 'PUT', '/settings', { [key]: '********more' })).status, 400);
      // Another address would be sent the kept password.
      const { rows: [url] } = await query(`SELECT value FROM settings WHERE key = 'snipeit_url'`);
      assert.equal((await call(admin, 'PUT', '/settings', { snipeit_url: 'https://elsewhere.example', [key]: '********' })).status, 400);
      assert.equal((await call(admin, 'PUT', '/settings', { snipeit_url: url?.value ?? '', [key]: '********' })).status, 200);
      await call(admin, 'PUT', '/settings', { [key]: 'new' });
      assert.equal(await stored(), 'new');
    }

    // Viewing as a teacher doesn't open the teacher's Google files.
    const teacher = await person('teacher', 'teacher');
    teacher.headers.authorization = `Bearer ${jwt.sign({ userId: teacher.id, email: teacher.email, role: 'teacher', impersonatedBy: { id: admin.id, email: admin.email } }, config.jwt.secret)}`;
    assert.equal((await call(teacher, 'GET', '/classpulse/google-slides/presentations')).status, 403);

    assert.equal((await call(student, 'POST', '/auth/refresh')).status, 200);
    await query('UPDATE users SET is_active = false WHERE id = $1', [student.id]);
    assert.equal((await call(student, 'POST', '/auth/refresh')).status, 401);

    // A backup made by someone who isn't a super admin doesn't hold the keys to everything.
    await query(`INSERT INTO settings (key, value) VALUES ('internal_secret', 'test') ON CONFLICT (key) DO NOTHING`);
    const keys = async (options) => openPayload(parseHeader(await createBackup('a passphrase', options)).rest, 'a passphrase').data.settings.map(r => r.key);
    assert.ok((await keys({ includeEnvIdentity: true })).includes('internal_secret'));
    const delegated = await keys();
    assert.ok(delegated.includes(key) && !delegated.includes('internal_secret') && !delegated.includes('replicator_password'));
  } finally {
    server.close();
    if (before) await query('UPDATE settings SET value = $2 WHERE key = $1', [key, before.value]);
    else await query('DELETE FROM settings WHERE key = $1', [key]);
    await query(`DELETE FROM settings WHERE key = 'snipeit_url' AND value = ''`);
    await query('DELETE FROM users WHERE google_id LIKE $1', [`${tag}-%`]);
  }
});
