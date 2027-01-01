// Lost Macs, through the real API and database. The database tests need what
// CI provides and are skipped without DATABASE_URL.
const { test, before, after } = require('node:test');
const assert  = require('node:assert/strict');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { parseLocation, parseStatus, pruneTrails } = require('../src/services/macLocation');
const { pool } = require('../src/db');

const tag    = `T${Date.now()}`;
const LOST   = `${tag}-LOST`;
const OTHER  = `${tag}-OTHER`;
const place  = { latitude: 38.5, longitude: -92.5, accuracy: 35.4, age: 5 };
const people = {};
let base, server, key, before_config, roleId, macTurn;

test('only believable locations are accepted', () => {
  assert.deepEqual(parseLocation(place), { ...place, accuracy: 35 });
  for (const bad of [null, 'here', {}, { ...place, latitude: 91 }, { ...place, longitude: '1' }, { ...place, accuracy: -1 },
    { ...place, accuracy: 50_000 }, { ...place, age: -60 }, { ...place, age: 86_400 }]) assert.equal(parseLocation(bad), null);
  assert.equal(parseStatus('granted'), 'granted');
  assert.equal(parseStatus('<b>'), null);
});

async function call(who, method, path, body) {
  const jwt = require('jsonwebtoken');
  const p = people[who];
  const token = jwt.sign({ userId: p.id, email: p.email, role: p.role }, require('../src/config').jwt.secret);
  const res = await fetch(base + path, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function checkIn(serial, extra = {}) {
  const res = await fetch(`${base}/mac-app/check-in`, {
    method: 'POST', headers: { 'X-ClassGuard-Key': key, 'content-type': 'application/json' },
    body: JSON.stringify({ serial_number: serial, location_status: 'granted', ...extra }),
  });
  assert.equal(res.status, 200);
  return res.json();
}
const saved = async (serial) => (await pool.query('SELECT * FROM mac_locations WHERE serial_number = $1 ORDER BY id', [serial])).rows;
const setMode = (mode, confirmed, who = 'boss') => call(who, 'PUT', '/mac-app/location-mode', { mode, confirmed });

before(async () => {
  if (!HAS_DB) return;
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/mac-app', require('../src/routes/macApp'));
  app.use('/mac-location', require('../src/routes/macLocation'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  // Test files run at the same time and share the one Mac settings row.
  macTurn = await pool.connect();
  await macTurn.query(`SELECT pg_advisory_lock(hashtext('test:mac_app_config'))`);
  ({ rows: [before_config] } = await pool.query('SELECT * FROM mac_app_config'));
  key = before_config.enrollment_key;
  await pool.query(`UPDATE mac_app_config SET location_mode = 'lost'`);
  for (const [name, role] of [['boss', 'superadmin'], ['helper', 'staff']]) {
    ({ rows: [people[name]] } = await pool.query(
      'INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id, email, role',
      [`${name}.${tag}@example.test`, `${name} Test`, role]));
  }
  ({ rows: [{ id: roleId }] } = await pool.query('INSERT INTO custom_roles (name) VALUES ($1) RETURNING id', [tag]));
  await pool.query(`INSERT INTO custom_role_permissions (role_id, permission_key) VALUES ($1, 'mac_location.view')`, [roleId]);
  await pool.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [people.helper.id, roleId]);
});

after(async () => {
  if (HAS_DB) {
    server.close();
    const ids = Object.values(people).map(p => p.id);
    await pool.query('UPDATE mac_app_config SET location_mode = $1, location_confirmed_by = $2, location_confirmed_at = $3, gate_location = $4',
      [before_config.location_mode, before_config.location_confirmed_by, before_config.location_confirmed_at, before_config.gate_location]);
    await macTurn.query('SELECT pg_advisory_unlock_all()');
    macTurn.release();
    for (const table of ['mac_locations', 'mac_lost_reports', 'mac_app_devices']) {
      await pool.query(`DELETE FROM ${table} WHERE serial_number LIKE $1`, [`${tag}%`]);
    }
    await pool.query('DELETE FROM custom_roles WHERE id = $1', [roleId]);
    await pool.query('DELETE FROM audit_log WHERE actor_id = ANY($1)', [ids]);
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
  }
});

test('by default only a Mac marked lost is asked, and kept', options, async () => {
  const answer = await checkIn(OTHER, { location: place });
  assert.equal(answer.location_every, null);
  assert.equal(answer.is_lost, false);
  assert.equal((await saved(OTHER)).length, 0, 'a location nobody asked for is thrown away');

  await checkIn(LOST);
  assert.equal((await call('boss', 'POST', `/mac-location/${LOST}/lost`, { note: 'Left on the bus' })).status, 201);
  assert.equal((await call('boss', 'POST', `/mac-location/${LOST}/lost`)).status, 409);
  assert.equal((await call('boss', 'POST', `/mac-location/${tag}-NONE/lost`)).status, 409);

  const lost = await checkIn(LOST, { location: place });
  assert.equal(lost.is_lost, true);
  assert.equal(lost.location_every, 300);
  await checkIn(LOST, { location: place });
  assert.equal((await saved(LOST)).length, 1, 'at most one a minute');
  assert.equal((await call('boss', 'DELETE', `/mac-app/devices/${LOST}`)).status, 409);
});

test('the list has no coordinates, and opening a Mac is recorded once', options, async () => {
  const { body } = await call('helper', 'GET', '/mac-location');
  const mac = body.macs.find(m => m.serial_number === LOST);
  assert.equal(mac.note, 'Left on the bus');
  assert.ok(mac.located_at);
  assert.doesNotMatch(JSON.stringify(body), /latitude|38\.5/);

  await call('helper', 'GET', `/mac-location/${LOST}`);
  const { body: one } = await call('helper', 'GET', `/mac-location/${LOST}`);
  assert.equal(one.places[0].latitude, 38.5);
  assert.equal(one.places[0].accuracy_m, 35);
  assert.deepEqual(one.views.map(v => v.name), ['helper Test']);
});

test('looking, marking, erasing and choosing the mode are separate permissions', options, async () => {
  assert.equal((await call('helper', 'POST', `/mac-location/${OTHER}/lost`)).status, 403);
  assert.equal((await call('helper', 'DELETE', `/mac-location/${LOST}/places`)).status, 403);
  assert.equal((await setMode('always', true, 'helper')).status, 403);
});

test('"all the time" needs a confirmation, keeps only the latest place, and is erased when switched off', options, async () => {
  assert.equal((await setMode('always')).status, 400);
  assert.equal((await setMode('always', true)).status, 200);
  const { body: info } = await call('boss', 'GET', '/mac-app');
  assert.equal(info.location_confirmed_by, people.boss.email);
  assert.ok(info.location_confirmed_at);

  assert.equal((await checkIn(OTHER)).location_every, 900);
  await checkIn(OTHER, { location: place });
  await checkIn(OTHER, { location: { ...place, latitude: 39 } });
  assert.deepEqual((await saved(OTHER)).map(p => p.latitude), [39]);

  assert.equal((await setMode('lost')).status, 200);
  assert.equal((await saved(OTHER)).length, 0);
  assert.equal((await saved(LOST)).length, 1, 'a lost Mac keeps its trail');
  const { body: off } = await call('boss', 'GET', '/mac-app');
  assert.equal(off.location_confirmed_by, null);
});

test('a found Mac stops reporting, and its trail goes after 30 days', options, async () => {
  assert.equal((await call('boss', 'POST', `/mac-location/${LOST}/found`)).status, 200);
  assert.equal((await call('boss', 'POST', `/mac-location/${LOST}/found`)).status, 409);
  assert.equal((await checkIn(LOST, { location: place })).location_every, null);
  await pruneTrails();
  assert.equal((await saved(LOST)).length, 1);
  await pool.query(`UPDATE mac_lost_reports SET found_at = NOW() - INTERVAL '31 days' WHERE serial_number = $1`, [LOST]);
  await pruneTrails();
  assert.equal((await saved(LOST)).length, 0);
});

test('requiring Location needs an unlock code first', options, async () => {
  await pool.query('UPDATE mac_app_config SET unlock_code_hash = NULL');
  const { status } = await call('boss', 'PUT', '/mac-app', { gate_location: true });
  await pool.query('UPDATE mac_app_config SET unlock_code_hash = $1', [before_config.unlock_code_hash]);
  assert.equal(status, 400);
});

// Here because it shares the Mac settings row with the tests above.
test('the page says when the Mac profile has to be downloaded again', options, async () => {
  const status = async () => (await call('boss', 'GET', '/mac-app')).body.profile;
  const old = before_config;
  try {
    await pool.query(`UPDATE mac_app_config SET server_url = 'https://cg.example.org', profile_number = 0, profile_hash = NULL, gate_location = false`);
    const first = await status();
    assert.equal(first.status, 'never');
    assert.match(first.file, /^ClassGuard_MDM_Profile_v[\d.]+-1\.mobileconfig$/);
    for (let i = 0; i < 2; i++) assert.equal((await call('boss', 'GET', '/mac-app/profile')).status, 200);
    assert.deepEqual({ ...await status(), downloaded_at: null }, { status: 'current', downloaded_at: null, file: first.file });

    await pool.query('UPDATE mac_app_config SET gate_location = true');
    const changed = await status();
    assert.equal(changed.status, 'changed');
    assert.match(changed.file, /-2\.mobileconfig$/);
    assert.equal((await call('helper', 'GET', '/mac-app/profile')).status, 403);
    assert.equal((await status()).status, 'changed', 'a refused download changes nothing');
    await call('boss', 'GET', '/mac-app/profile');
    assert.equal((await status()).file, changed.file);
    assert.equal((await status()).status, 'current');
  } finally {
    await pool.query(
      `UPDATE mac_app_config SET server_url = $1, profile_number = $2, profile_hash = $3, profile_downloaded_at = $4, gate_location = $5`,
      [old.server_url, old.profile_number, old.profile_hash, old.profile_downloaded_at, old.gate_location]
    );
  }
});
