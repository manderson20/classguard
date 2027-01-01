// Which student devices ClassGuard isn't working on, and why. Uses the migrated
// test database and Redis that CI provides.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkChromebook, checkMac, roleOfOu } = require('../src/services/deviceProtection');

const DAY = 86_400_000;
const now = Date.parse('2027-03-20T18:00:00Z');
const ago = days => new Date(now - days * DAY);

test('a Chromebook is judged by the days it was used', () => {
  const base = { now, idleMs: 14 * DAY, judgeFrom: now - 10 * DAY, judgeDay: '2027-03-10', current: { version: '0.0.44', since: now - 9 * DAY } };
  const check = (d, more) => { const { reasons, waiting } = checkChromebook(d, { ...base, ...more }); return waiting ? 'waiting' : reasons.join(); };
  const working = { used_on: '2027-03-19', seen: ago(1), version: '0.0.44' };
  assert.equal(check(working, { seenDay: '2027-03-19' }), '');
  assert.equal(check({ ...working, used_on: '2027-03-20' }, { seenDay: '2027-03-19' }), 'stopped');
  assert.equal(check({ ...working, version: '0.0.41' }, { seenDay: '2027-03-19' }), 'old_version');
  assert.equal(check({ ...working, version: '0.0.41' }, { seenDay: '2027-03-19', current: { version: '0.0.44', since: now - DAY } }), '', 'just came out');
  assert.equal(check({ used_on: '2027-03-19' }), 'never_seen');
  assert.equal(check({ used_on: '2027-03-09' }), 'waiting', 'not used since ClassGuard began to look');
  assert.equal(check({ used_on: '2027-03-19' }, { judgeFrom: null }), 'waiting', 'no Chromebook has reported yet');
  assert.equal(check({ last_seen: ago(1) }), 'waiting', 'only on at the sign-in screen');
  assert.equal(check({ used_on: '2027-02-01', seen: ago(40) }, { seenDay: '2027-02-08' }), 'idle');
});

test('a Mac is judged by what the app says and when', () => {
  const check = (d, config = {}) => checkMac({ has_app: true, version: '1.0', screen_recording: true, mdm_seen: ago(0), seen: ago(0), site_filter_seen_at: ago(0), ...d },
    { now, idleMs: 14 * DAY, latest: '1.0', config: { site_filter: true, ...config } }).reasons.join();
  assert.equal(check({}), '');
  assert.equal(check({ has_app: false, seen: null }), 'no_app');
  assert.equal(check({ seen: ago(5), site_filter_seen_at: ago(5) }), 'stopped');
  assert.equal(check({ version: '0.9', screen_recording: false }), 'old_version,screen_recording');
  assert.equal(check({ screen_recording: null }), '', 'an unknown permission is no problem');
  assert.equal(check({ site_filter_seen_at: null }), 'site_filter');
  assert.equal(check({ site_filter_seen_at: null }, { site_filter: false }), '');
  assert.equal(check({ location_status: 'denied' }), '');
  assert.equal(check({ location_status: 'denied' }, { gate_location: true }), 'location');
  assert.equal(check({ mdm_seen: ago(30), seen: ago(30) }), 'idle');
  assert.equal(check({ mdm_seen: null }), '', 'a Mac Mosyle doesn’t know');
});

test('the longest matching organizational unit decides', () => {
  const rules = [{ ouPrefix: '/Students', role: 'student' }, { ouPrefix: '/Students/Helpers', role: 'teacher' }];
  assert.deepEqual(['/Students/High', '/Students/Helpers', '/StudentsX', null].map(ou => roleOfOu(ou, rules)), ['student', 'teacher', null, null]);
});

test('devices of students are listed, those of staff are not', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const { overview, sawChromebook, counts } = require('../src/services/deviceProtection');
  const tag = `prot${Date.now().toString(36)}`;
  const today = new Date().toISOString().slice(0, 10);
  const users = {};
  const user = async (name, role) => {
    users[name] = (await query(`INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, $3, $4) RETURNING id, email`,
      [`${tag}-${name}`, `${name}-${tag}@s.example`, `${name} ${tag}`, role])).rows[0];
  };
  const device = (source, id, { email = null, raw = {}, status = 'ACTIVE', os = 'ChromeOS', seen = new Date(), synced = new Date() }) => query(
    `INSERT INTO integration_devices (source, external_id, serial_number, device_name, os_type, assigned_email, status, last_seen, raw_data, synced_at)
     VALUES ($1, $2, $2, $2, $3, $4, $5, $6, $7, $8)`, [source, `${tag}-${id}`, os, email, status, seen, JSON.stringify(raw), synced]);
  const used = { activeTimeRanges: [{ date: today, activeTime: 3_600_000 }, { date: '2020-01-01', activeTime: 3_600_000 }] };
  const mine = list => Object.fromEntries(list.filter(d => d.id.toLowerCase().startsWith(tag)).map(d => [d.id.slice(tag.length + 1).toLowerCase(), d.reasons.join()]).sort());
  try {
    await user('ann', 'student'); await user('ben', 'student'); await user('tea', 'teacher');
    // Long enough ago that Chromebooks that never reported count.
    await query(`INSERT INTO chrome_devices (device_id, first_seen_at) VALUES ($1, NOW() - INTERVAL '30 days')`, [`${tag}-first`]);

    await device('google_admin', 'works',  { email: users.ann.email, raw: used });
    await device('google_admin', 'silent', { raw: { ...used, recentUsers: [{ type: 'USER_TYPE_UNMANAGED' }, { type: 'USER_TYPE_MANAGED', email: users.ben.email.toUpperCase() }, { email: users.tea.email }] } });
    await device('google_admin', 'cart',   { raw: { ...used, orgUnitPath: '/Nowhere' } });
    await device('google_admin', 'staff',  { email: users.tea.email, raw: { ...used, recentUsers: [{ email: users.ann.email }] } });
    await device('google_admin', 'gone',   { email: users.ann.email, raw: used, status: 'DEPROVISIONED' });
    await device('google_admin', 'removed', { email: users.ben.email, raw: used, synced: new Date(Date.now() - 5 * DAY) });
    await device('google_admin', 'odd',    { email: users.ann.email, raw: { activeTimeRanges: null, recentUsers: 'x' } });
    await sawChromebook({ deviceId: `${tag}-works`, version: '0.0.44', userId: users.ann.id });
    await sawChromebook({ deviceId: "x' --", version: '0.0.44', userId: users.ann.id });

    await device('mosyle', 'noapp',    { os: 'macOS', email: users.ann.email });
    await device('mosyle', 'mstaff',   { os: 'macOS', email: users.tea.email });
    await device('mosyle', 'ipad',     { os: 'iPadOS', email: users.ann.email });
    await device('mosyle', 'nobody',   { os: 'macOS' });
    await device('mosyle', 'exempt',   { os: 'macOS', email: users.ben.email });
    await query(`INSERT INTO mac_app_devices (serial_number, app_version, never_cover) VALUES (UPPER($1), '0.0.1', true)`, [`${tag}-exempt`]);
    await device('mosyle', 'oldapp',   { os: 'macOS', email: users.ben.email });
    await query(`INSERT INTO mac_app_devices (serial_number, screen_recording) VALUES (UPPER($1), false)`, [`${tag}-oldapp`]);

    const result = await overview();
    const listed = mine(result.devices);
    assert.deepEqual(Object.keys(listed), ['noapp', 'oldapp', 'silent']);
    assert.equal(listed.silent, 'never_seen');
    assert.equal(listed.noapp, 'no_app');
    assert.match(listed.oldapp, /screen_recording/);
    assert.deepEqual(Object.keys(mine(result.unknown)), ['cart', 'nobody']);
    assert.equal(result.devices.find(d => d.id === `${tag}-silent`).person, `ben ${tag}`);
    assert.ok((await counts()).chromebooks_unprotected >= 1);
  } finally {
    await query('DELETE FROM chrome_devices WHERE device_id LIKE $1', [`${tag}%`]);
    await query('DELETE FROM mac_app_devices WHERE serial_number LIKE UPPER($1)', [`${tag}%`]);
    await query('DELETE FROM integration_devices WHERE external_id LIKE $1', [`${tag}%`]);
    await query('DELETE FROM users WHERE google_id LIKE $1', [`${tag}%`]);
  }
});
