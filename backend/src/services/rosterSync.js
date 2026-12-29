// Keeps people, groups and classes current: the nightly run, and saving how
// each sync went. The syncs themselves are in google.js, googleClassroom.js
// and oneRoster.js.
const { pool } = require('../db');

async function setSetting(key, value) {
  await pool.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, value]
  );
}

// Syncs run after the response is sent or at night, so the page can only tell
// from last_<key>_error whether one worked. Never throws.
async function recordOutcome(key, run) {
  try {
    await run();
    await setSetting(`last_${key}_error`, '');
  } catch (err) {
    console.error(`[sync] ${key}:`, err.message);
    await setSetting(`last_${key}_error`, err.message).catch(() => {});
  }
}

const syncClassroom = (actorId) => recordOutcome('classroom', () =>
  require('./googleClassroom').syncClassroom(actorId, msg => console.log('[classroom]', msg)));

async function syncOneRoster(id) {
  try {
    await require('./oneRoster').syncOneRoster(id, msg => console.log('[oneroster]', msg));
  } catch (err) {
    console.error(`[oneroster] sync ${id}:`, err.message);
    await pool.query('UPDATE oneroster_sources SET last_error = $1 WHERE id = $2', [err.message, id]).catch(() => {});
  }
}

// Students a sync put in this class who aren't in its roster any more. Students
// a teacher added by hand stay.
async function dropMissingStudents(classId, source, studentIds) {
  await pool.query(
    'DELETE FROM class_members WHERE class_id = $1 AND sync_source = $2 AND student_id != ALL($3::uuid[])',
    [classId, source, studentIds]
  );
}

// One after the other, because classes need the people. Each source joins once
// someone has synced it by hand and seen that it does what they want.
async function runNightly() {
  const { rows } = await pool.query(
    `SELECT key FROM settings WHERE key IN ('last_google_sync', 'last_classroom_sync') AND value <> ''`
  );
  const synced = new Set(rows.map(r => r.key));
  if (synced.has('last_google_sync')) {
    await recordOutcome('google', () => require('./google').syncAll(null, { unattended: true }));
  }
  if (synced.has('last_classroom_sync')) await syncClassroom(null);

  const { rows: sources } = await pool.query(
    'SELECT id FROM oneroster_sources WHERE is_active = true AND last_sync IS NOT NULL ORDER BY created_at'
  );
  for (const { id } of sources) await syncOneRoster(id);
}

module.exports = { recordOutcome, syncClassroom, syncOneRoster, dropMissingStudents, runNightly };
