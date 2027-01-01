// Locking Macs, blocking apps and live screens, through the real API and
// database. Skipped without DATABASE_URL.
const { test, before, after } = require('node:test');
const assert  = require('node:assert/strict');
const { lockMacAppConfig, unlockMacAppConfig } = require('./helpers/macAppConfig');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { pool } = require('../src/db');
const events = require('../src/events');

const tag    = `C${Date.now()}`;
const KEY    = 'c'.repeat(64);
const people = {};
const classes = {};
let base, server, enrollment;

async function call(who, method, path, body) {
  const jwt = require('jsonwebtoken');
  const p = people[who];
  const token = jwt.sign({ userId: p.id, email: p.email, role: p.role }, require('../src/config').jwt.secret);
  const res = await fetch(base + path, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function mac(path, name, body = {}, key = KEY, signal) {
  const res = await fetch(`${base}/mac-app/${path}`, {
    method: 'POST', signal,
    headers: { 'X-ClassGuard-Key': enrollment, 'content-type': 'application/json', 'X-ClassGuard-Device-Key': key },
    body: JSON.stringify({ serial_number: `${tag}-${name}`, ...body }),
  });
  return { status: res.status, body: await res.json() };
}
const live = async (name, rev) => {
  const { status, body } = await mac('live', name, { rev });
  assert.equal(status, 200);
  return body;
};
// Long enough for the open request to be waiting.
const settle = () => new Promise(resolve => { setTimeout(resolve, 150); });

before(async () => {
  if (!HAS_DB) return;
  const express = require('express');
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.use('/mac-app', require('../src/routes/macApp'));
  app.use('/mac-control', require('../src/routes/macControl'));
  app.use('/extension', require('../src/routes/extension'));
  app.use('/classes', require('../src/routes/classes'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  ({ rows: [{ enrollment_key: enrollment }] } = await pool.query('SELECT enrollment_key FROM mac_app_config'));
  for (const [name, role] of [['boss', 'superadmin'], ['teacher', 'teacher'], ['other', 'teacher'], ['kid', 'student'], ['kid2', 'student'], ['staff', 'teacher']]) {
    ({ rows: [people[name]] } = await pool.query(
      'INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id, email, role',
      [`${name}.${tag}@example.test`.toLowerCase(), name, role]));
  }
  for (const [name, members] of [['teacher', ['kid', 'kid2']], ['other', []]]) {
    ({ rows: [{ id: classes[name] }] } = await pool.query(
      'INSERT INTO classes (name, teacher_id) VALUES ($1, $2) RETURNING id', [`${tag} ${name}`, people[name].id]));
    for (const m of members) await pool.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [classes[name], people[m].id]);
  }
  for (const [serial, who] of [['KID', 'kid'], ['KID2', 'kid2'], ['STAFF', 'staff']]) {
    await pool.query(
      `INSERT INTO integration_devices (source, external_id, serial_number, assigned_email) VALUES ('mosyle', $1, $1, $2)`,
      [`${tag}-${serial}`, people[who].email]);
    await mac('check-in', serial);
  }
});

after(async () => {
  if (!HAS_DB) return;
  await pool.query('DELETE FROM mac_app_devices WHERE serial_number LIKE $1', [`${tag}%`]);
  await pool.query('DELETE FROM integration_devices WHERE external_id LIKE $1', [`${tag}%`]);
  await pool.query('DELETE FROM classes WHERE id = ANY($1)', [Object.values(classes)]);
  await pool.query('DELETE FROM mac_screen_locks WHERE student_id = ANY($1)', [Object.values(people).map(p => p.id)]);
  await pool.query('UPDATE users SET is_active = false WHERE id = ANY($1)', [Object.values(people).map(p => p.id)]);
  server.closeAllConnections();
  server.close();
});

test('a lock reaches a waiting Mac at once, and ends with Unlock', options, async () => {
  const first = await live('KID');
  assert.deepEqual([first.lock, first.blocked_apps], [null, []]);

  let waiting = live('KID', first.rev);
  await settle();
  const started = Date.now();
  assert.equal((await call('teacher', 'POST', '/extension/lock-request', { student_id: people.kid.id, message: 'Eyes up' })).status, 200);
  const locked = await waiting;
  assert.ok(Date.now() - started < 3000);
  assert.equal(locked.lock.message, 'Eyes up');
  assert.ok(locked.lock.seconds > 7100 && locked.lock.seconds <= 7200, 'a forgotten lock ends by itself');

  const { body: cls } = await call('teacher', 'GET', `/classes/${classes.teacher}`);
  assert.deepEqual(cls.members.map(m => [m.full_name, m.mac_connected]), [['kid', true], ['kid2', false]]);

  waiting = live('KID', locked.rev);
  await settle();
  await call('teacher', 'POST', '/extension/unlock-request', { student_id: people.kid.id });
  assert.equal((await waiting).lock, null);
});

test('Teacher Override on the Mac unlocks the student everywhere', options, async () => {
  const code = 'override-test-code';
  const { rows: [before] } = await pool.query('SELECT unlock_code_hash FROM mac_app_config');
  await pool.query('UPDATE mac_app_config SET unlock_code_hash = $1', [require('../src/services/macApp').hashUnlockCode(code)]);
  const unlocked = [];
  const listen = ({ studentId }) => unlocked.push(studentId);
  events.on('teacher:unlock_request', listen);
  try {
    await call('teacher', 'POST', '/extension/lock-request', { student_id: people.kid.id });
    await settle();
    for (const wrong of ['not the right code', undefined, { $ne: 1 }]) {
      assert.equal((await mac('override', 'KID', { code: wrong })).status, 403);
    }
    assert.equal((await mac('override', 'KID', { code }, 'd'.repeat(64))).status, 403, 'only with the Mac\'s own key');
    assert.deepEqual(unlocked, []);
    assert.ok((await live('KID')).lock);

    assert.equal((await mac('override', 'KID', { code })).status, 200);
    await settle();
    assert.deepEqual(unlocked, [people.kid.id]);
    assert.equal((await live('KID')).lock, null);
    const { rows } = await pool.query(`SELECT teacher_id, detail FROM teacher_actions WHERE student_id = $1 AND action_type = 'unlock' ORDER BY created_at DESC LIMIT 1`, [people.kid.id]);
    assert.deepEqual(rows, [{ teacher_id: null, detail: 'Teacher Override on the Mac' }]);

    assert.equal((await mac('override', 'STAFF', { code })).status, 200);
    assert.equal(unlocked.length, 1);
  } finally {
    events.off('teacher:unlock_request', listen);
    await pool.query('UPDATE mac_app_config SET unlock_code_hash = $1', [before.unlock_code_hash]);
  }
});

test('several students at once, without staff', options, async () => {
  const ids = [people.kid.id, people.kid2.id, people.staff.id];
  assert.equal((await call('teacher', 'POST', '/extension/lock-request', { student_ids: ids })).status, 403, 'not all on the roster');
  assert.equal((await call('boss', 'POST', '/extension/lock-request', { student_ids: ids })).body.students, 2);
  await settle();
  assert.ok((await live('KID')).lock);
  assert.ok((await live('KID2')).lock);
  assert.equal((await live('STAFF')).lock, null);

  await pool.query(`INSERT INTO mac_screen_locks (student_id, expires_at) VALUES ($1, NOW() + INTERVAL '1 hour')`, [people.staff.id]);
  assert.equal((await live('STAFF')).lock, null, 'a staff Mac is never locked, whatever is saved');

  await pool.query('UPDATE mac_app_devices SET never_cover = true WHERE serial_number = $1', [`${tag}-KID2`]);
  assert.equal((await live('KID2')).lock, null, 'nor one marked never cover');
  await pool.query('UPDATE mac_app_devices SET never_cover = false WHERE serial_number = $1', [`${tag}-KID2`]);
  await call('boss', 'POST', '/extension/unlock-request', { student_ids: ids });
  await settle();
  assert.equal((await live('KID')).lock, null);
});

test('Chrome only is for students\' Macs', options, async () => {
  await lockMacAppConfig(pool);
  const { rows: [saved] } = await pool.query('SELECT chrome_only FROM mac_app_config');
  const { rev, chrome_only } = await live('KID');
  assert.equal(chrome_only, saved.chrome_only);
  await pool.query('UPDATE mac_app_config SET chrome_only = true');
  const changed = await live('KID', saved.chrome_only ? undefined : rev);
  assert.equal(changed.chrome_only, true);
  assert.equal((await live('STAFF')).chrome_only, false);
  // Dry run and passive mode turn it off, except for students in a test class.
  const redis = require('../src/redis');
  const get = redis.get;
  redis.get = async (key) => (key === 'classguard:dry-run' ? '{"active":true,"passive":true}' : get.call(redis, key));
  assert.equal((await live('KID', changed.rev)).chrome_only, false);
  const { sismember } = redis;
  redis.sismember = async (key, id) => Number(id === people.kid.id);
  assert.equal((await live('KID')).chrome_only, true);
  Object.assign(redis, { get, sismember });
  await require('../src/services/dryRun').currentState();
  await pool.query('UPDATE mac_app_config SET chrome_only = $1', [saved.chrome_only]);
  unlockMacAppConfig();
});

test('a ClassPulse lock leaves the Mac open', options, async () => {
  events.emit('teacher:lock_request', { studentId: people.kid.id, targetPath: '/pulse/x', allowPulse: true });
  await settle();
  assert.equal((await live('KID')).lock, null);
});

test('blocking an app for a class, and ending the class', options, async () => {
  const path = `/mac-control/${classes.teacher}/blocks`;
  const game = { app_id: 'com.example.game', app_name: 'Game', minutes: 60 };
  const { rev } = await live('KID');
  const waiting = live('KID', rev);
  await settle();
  assert.equal((await call('teacher', 'POST', path, game)).body.students, 2);
  const [blocked] = (await waiting).blocked_apps;
  assert.deepEqual([blocked.id, blocked.name], ['com.example.game', 'Game']);
  assert.ok(blocked.seconds > 3500 && blocked.seconds <= 3600);

  assert.equal((await call('teacher', 'DELETE', path, { app_id: game.app_id, student_ids: [people.kid.id] })).status, 200);
  assert.equal((await live('KID')).blocked_apps.length, 0);
  assert.equal((await live('KID2')).blocked_apps.length, 1);

  for (const [who, body, status] of [
    ['other', game, 403], ['kid', game, 403], ['teacher', { ...game, app_id: 'com.apple.Finder' }, 400],
    ['teacher', { ...game, minutes: 5000 }, 400], ['teacher', { ...game, student_ids: [people.staff.id] }, 400], ['teacher', { ...game, app_id: '' }, 400],
  ]) assert.equal((await call(who, 'POST', path, body)).status, status, `${who} ${JSON.stringify(body)}`);

  const { rows: [lesson] } = await pool.query('INSERT INTO lesson_sessions (class_id, teacher_id) VALUES ($1, $2) RETURNING id', [classes.teacher, people.teacher.id]);
  assert.equal((await call('teacher', 'DELETE', `/classes/${classes.teacher}/lessons/${lesson.id}`)).status, 200);
  assert.equal((await live('KID2')).blocked_apps.length, 0);
  await pool.query('DELETE FROM lesson_sessions WHERE id = $1', [lesson.id]);
});

test('the list of open apps comes from the Macs', options, async () => {
  const { rev } = await live('KID');
  const waiting = live('KID', rev);
  await settle();
  const listing = call('teacher', 'GET', `/mac-control/${classes.teacher}/apps`);
  assert.equal((await waiting).send_apps, true);
  await mac('reply', 'KID', { apps: [{ id: 'com.example.game', name: 'Game' }, { id: 'com.apple.finder', name: 'Finder' }, null] });
  const { body } = await listing;
  assert.deepEqual(body.open, [{ id: 'com.example.game', name: 'Game', students: 1 }]);
});

test('a screen is only passed on when someone asked for it', options, async () => {
  const frames = [];
  const listen = (f) => { if (f.studentId === people.kid2.id) frames.push(f); };
  events.on('student:liveview_frame', listen);
  const data_url = 'data:image/jpeg;base64,AAAA';
  const { rev } = await live('KID2');
  await mac('reply', 'KID2', { screen: { data_url, size: 'full' } });
  assert.equal(frames.length, 0);

  const waiting = live('KID2', rev);
  await settle();
  events.emit('admin:liveview_request', { studentId: people.kid2.id, size: 'full' });
  assert.equal((await waiting).send_screen, 'full');
  await mac('reply', 'KID2', { screen: { data_url: 'data:text/html;base64,AAAA', size: 'full' } });
  await mac('reply', 'KID2', { screen: { data_url, size: 'full' } });
  assert.equal(frames.length, 1);
  assert.equal(frames[0].source, 'mac');
  events.off('student:liveview_frame', listen);
});

test('needs the Mac\'s own key, and a newer request replaces an older one', options, async () => {
  assert.equal((await mac('live', 'KID', {}, 'd'.repeat(64))).status, 403);
  assert.equal((await mac('reply', 'NOBODY')).status, 403);
  const { rev } = await live('KID');
  const older = mac('live', 'KID', { rev });
  await settle();
  const hangUp = new AbortController();
  const newer = mac('live', 'KID', { rev }, KEY, hangUp.signal).catch(() => 'closed');
  assert.equal((await older).status, 409);
  await settle();
  hangUp.abort();
  assert.equal(await newer, 'closed');
});
