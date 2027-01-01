// Each staff member's own override code. It ends a teacher's lock on any
// student's device (Teacher Override), in Chrome and in the ClassGuard app for
// Macs, and pauses the app's setup screen.
//
// Chrome sends the code here to be checked. The Mac checks a code itself, so it also works offline. It gets a fingerprint
// of each code that works there, and a student may find those. They are of no
// use without the code: a code has 45 random bits and every guess takes
// ROUNDS hashes. They can't be used to report an override either, because a
// report is signed with the slow hash they were made from.
const crypto = require('crypto');
const { promisify } = require('util');
const { query, withTransaction } = require('../db');
const { seal, open } = require('./secretBox');
const { assignedUser } = require('./macAppUse');
const { LOCK_ID } = require('./macControl');
const { deviceAt } = require('./lockHistory');
const events = require('../events');
const { isClassroom } = require('./permissionCatalog');

const pbkdf2    = promisify(crypto.pbkdf2);
const ALPHABET  = '0123456789abcdefghjkmnpqrstvwxyz'; // no i, l, o or u
const LENGTH    = 9;
const ROUNDS    = 600_000; // the Mac is told, so this can go up for new installs only
const KEEP_DAYS = 365;
const SCREENS   = ['lock', 'setup'];
const SYSTEMS   = ['cros', 'mac', 'win', 'linux']; // as Chrome names them

const generate  = () => Array.from({ length: LENGTH }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
const pretty    = (code) => code.match(/.{1,3}/g).join('-');
// Must match StaffCode.swift, with what people mistype.
const normalize = (code) => String(code).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/o/g, '0').replace(/[il]/g, '1');
const slowHash  = async (code, salt) => (await pbkdf2(normalize(code), salt, ROUNDS, 32, 'sha256')).toString('hex');
const fingerprint = (hash, serial) => crypto.createHash('sha256').update(`${hash}:${serial}`).digest('hex');
const sign      = (hash, { id, serial, screen, usedAt }) =>
  crypto.createHmac('sha256', hash).update(`${id}|${serial}|${screen}|${usedAt}`).digest('hex');

const getSalt = async () => (await query('SELECT override_salt FROM mac_app_config')).rows[0].override_salt;

// SQL: does staff account u hold this permission? Same rule as services/permissions.js:
// a role limited to some schools or OUs only gives Classroom permissions here.
const holds = (permission) => `(u.role = 'superadmin' OR EXISTS (
  SELECT 1 FROM custom_role_permissions p JOIN custom_roles r ON r.id = p.role_id
  WHERE p.permission_key = '${permission}'
    AND (r.base_role = u.role OR r.id IN (SELECT role_id FROM user_roles WHERE user_id = u.id))
    ${isClassroom(permission) ? '' : 'AND NOT EXISTS (SELECT 1 FROM role_limits l WHERE l.user_id = u.id AND l.role_id = r.id)'}))`;
// Teachers can unlock any student's device, not only their own students', so that
// they can step in for each other. Every use is on record.
const WORKING = `c.replaced_at IS NULL AND c.is_on AND u.is_active AND u.role <> 'student'
  AND (${holds('mac_setup_pause.edit')} OR ${holds('class_control.edit')})`;

// What a Mac needs to check codes by itself.
async function forMac(serial) {
  const { rows } = await query(
    `SELECT c.code_hash, ${holds('mac_setup_pause.edit')} AS setup FROM staff_override_codes c JOIN users u ON u.id = c.user_id
     WHERE ${WORKING} ORDER BY c.code_hash`
  );
  const prints = (list) => list.map(r => fingerprint(r.code_hash, serial));
  return { salt: await getSalt(), rounds: ROUNDS, lock: prints(rows), setup: prints(rows.filter(r => r.setup)) };
}

const current = async (userId) => (await query(
  'SELECT code_sealed, is_on, created_at FROM staff_override_codes WHERE user_id = $1 AND replaced_at IS NULL', [userId]
)).rows[0] || null;

async function mine(userId) {
  const row = await current(userId);
  if (!row) return { code: null, is_on: true };
  const code = row.is_on ? open(row.code_sealed) : null;
  return { code: code && pretty(code), is_on: row.is_on, created_at: row.created_at };
}

// A new code for someone. The old one stops working, and stays on record so a
// use that a Mac reports later still shows who it was.
async function replace(userId, actorId) {
  const code = generate();
  const hash = await slowHash(code, await getSalt());
  await withTransaction(async (client) => {
    // One at a time for each person.
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const { rows: [old] } = await client.query(
      'UPDATE staff_override_codes SET replaced_at = NOW(), code_sealed = NULL WHERE user_id = $1 AND replaced_at IS NULL RETURNING is_on', [userId]);
    // The code is unique across everyone, also those that were replaced.
    await client.query(
      'INSERT INTO staff_override_codes (code_hash, user_id, code_sealed, is_on) VALUES ($1, $2, $3, $4)', [hash, userId, seal(code), old?.is_on ?? true]);
    await audit(client, actorId, old ? 'override_code_replaced' : 'override_code_created', userId);
  });
}

async function setOn(userId, on, actorId) {
  return withTransaction(async (client) => {
    const { rowCount } = await client.query(
      'UPDATE staff_override_codes SET is_on = $2 WHERE user_id = $1 AND replaced_at IS NULL', [userId, on]);
    if (rowCount) await audit(client, actorId, on ? 'override_code_turned_on' : 'override_code_turned_off', userId);
    return rowCount > 0;
  });
}

const audit = (client, actorId, action, userId) => client.query(
  `INSERT INTO audit_log (actor_id, action, target_type, target_id) VALUES ($1, $2, 'user', $3)`, [actorId, action, userId]);

// Saves what a Mac reports about a code that was typed there, and unlocks the
// student in Chrome and on the class page too. A Mac that was offline reports
// it later. Returns an error, or null.
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
// `about`: whose screen it was, when that isn't who uses the device now.
async function report(serial, body, about) {
  const { id, screen, lock_id: lockId, used_at: usedAt, ok, proof } = body;
  if (typeof id !== 'string' || !UUID.test(id) || !SCREENS.includes(screen) || !Number.isInteger(usedAt) || typeof ok !== 'boolean') {
    return 'id, screen, used_at and ok are required';
  }
  // The Mac's own clock, which can be wrong.
  const at = new Date(Math.min(Math.max(usedAt * 1000, Date.now() - KEEP_DAYS * 86_400_000), Date.now()));
  const student = about === undefined ? await assignedUser(serial) : about;
  const studentId = student?.role === 'student' ? student.id : null;
  const staff = ok ? await whoSigned(proof, { id, serial, screen, usedAt }) : null;
  const { rowCount } = await query(
    `INSERT INTO staff_override_log (id, place, system, serial_number, student_id, staff_id, screen, ok, used_at)
     VALUES ($1, 'mac_app', (SELECT CASE system WHEN 'windows' THEN 'win' ELSE system END FROM mac_app_devices WHERE serial_number = $2), $2, $3, $4, $5, $6, $7)
     ON CONFLICT (id) DO NOTHING`, [id, serial, studentId, staff?.id || null, screen, ok, at]
  );
  if (!rowCount || !staff || screen !== 'lock' || !studentId) return null;

  // A code ends one lock. Nothing to unlock if that one is over, if a teacher
  // has locked the student again since, or if the code has stopped working.
  const { rows: [now] } = await query(
    `SELECT EXISTS (SELECT 1 FROM staff_override_codes c JOIN users u ON u.id = c.user_id
                    WHERE c.code_hash = $1 AND ${WORKING}) AS works,
            EXISTS (SELECT 1 FROM mac_screen_locks WHERE student_id = $2 AND ${LOCK_ID} = $3) AS locked`,
    [staff.code_hash, studentId, String(lockId)]
  );
  if (now.works && now.locked) await unlock(studentId, staff.id, 'Teacher Override on the computer', at);
  return null;
}

async function unlock(studentId, staffId, detail, at) {
  events.emit('teacher:unlock_request', { studentId, how: 'override', staffId, at });
  await query(
    `INSERT INTO teacher_actions (teacher_id, student_id, action_type, detail) VALUES ($1, $2, 'unlock', $3)`, [staffId, studentId, detail]
  );
}

// A code typed on the lock screen in Chrome. Is it right? Then the student is
// unlocked everywhere.
async function useInChrome(studentId, code, system, ip) {
  const device = await deviceAt(ip, studentId);
  const { rows: [staff] } = await query(
    `SELECT u.id FROM staff_override_codes c JOIN users u ON u.id = c.user_id WHERE c.code_hash = $1 AND ${WORKING}`,
    [await slowHash(code, await getSalt())]
  );
  await query(
    `INSERT INTO staff_override_log (id, place, system, student_id, staff_id, screen, ok, used_at, device_name, serial_number, ip)
     VALUES (gen_random_uuid(), 'chrome', $1, $2, $3, 'lock', $4, NOW(), $5, $6, $7)`,
    [SYSTEMS.includes(system) ? system : null, studentId, staff?.id || null, !!staff, device.name, device.serial, String(ip).replace('::ffff:', '')]
  );
  if (staff) await unlock(studentId, staff.id, 'Teacher Override in Chrome');
  return !!staff;
}

async function whoSigned(proof, signed) {
  if (typeof proof !== 'string' || !/^[0-9a-f]{64}$/.test(proof)) return null;
  const { rows } = await query('SELECT user_id AS id, code_hash FROM staff_override_codes');
  return rows.find(r => crypto.timingSafeEqual(Buffer.from(sign(r.code_hash, signed)), Buffer.from(proof))) || null;
}

const prune = async () => {
  await query('DELETE FROM staff_override_log WHERE used_at < NOW() - make_interval(days => $1)', [KEEP_DAYS]);
  await query('DELETE FROM staff_override_codes WHERE replaced_at < NOW() - make_interval(days => $1)', [KEEP_DAYS]);
};

module.exports = { ROUNDS, normalize, slowHash, fingerprint, sign, forMac, mine, current, replace, setOn, report, useInChrome, prune };
