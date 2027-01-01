// Keeps people, groups and classes current: the nightly run, and saving how
// each sync went. The syncs themselves are in google.js, googleClassroom.js
// and oneRoster.js.
const { pool } = require('../db');
const events = require('../events');

async function setSetting(key, value) {
  await pool.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, value]
  );
}

// Syncs run after the response is sent or at night, so the page can only tell
// from last_<key>_error whether one worked. last_<key>_error_kind says what the
// message is about: 'failed', or what the sync put in err.kind ('skipped': some
// were left out, 'held': too many accounts were missing to turn them off).
// Returns the error, or null. Never throws.
async function recordOutcome(key, run) {
  try {
    await run();
    await setSetting(`last_${key}_error`, '');
    return null;
  } catch (err) {
    console.error(`[sync] ${key}:`, err.message);
    await setSetting(`last_${key}_error_kind`, err.kind || 'failed').catch(() => {});
    await setSetting(`last_${key}_error`, err.message).catch(() => {});
    return err;
  }
}

const syncClassroom = (actorId) => recordOutcome('classroom', () =>
  require('./googleClassroom').syncClassroom(actorId, msg => console.log('[classroom]', msg)));

async function syncOneRoster(id) {
  try {
    await require('./oneRoster').syncOneRoster(id, msg => console.log('[oneroster]', msg));
  } catch (err) {
    console.error(`[oneroster] sync ${id}:`, err.message);
    await pool.query(`UPDATE oneroster_sources SET last_error = $1, last_error_kind = 'failed' WHERE id = $2`, [err.message, id]).catch(() => {});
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

// A class that was combined into another keeps syncing, and its students go to
// the class it went into ('merged'). They leave with it too.
async function refreshCombined() {
  const { rows } = await pool.query(
    `WITH wanted AS (
       SELECT DISTINCT c.merged_into AS class_id, cm.student_id
       FROM classes c JOIN class_members cm ON cm.class_id = c.id WHERE c.merged_into IS NOT NULL
     ), gone AS (
       DELETE FROM class_members cm WHERE cm.sync_source = 'merged'
         AND NOT EXISTS (SELECT 1 FROM wanted w WHERE w.class_id = cm.class_id AND w.student_id = cm.student_id)
       RETURNING student_id
     ), added AS (
       INSERT INTO class_members (class_id, student_id, sync_source) SELECT class_id, student_id, 'merged' FROM wanted
       ON CONFLICT DO NOTHING RETURNING student_id
     )
     SELECT student_id FROM gone UNION SELECT student_id FROM added`);
  const { invalidatePolicy } = require('./policyResolver');
  for (const { student_id } of rows) {
    await invalidatePolicy(student_id);
    events.emit('policy:updated', { studentId: student_id });
  }
}

// One after the other, because classes need the people. Each source joins once
// someone has synced it by hand and seen that it does what they want.
async function runNightly() {
  const { rows } = await pool.query(
    `SELECT key FROM settings WHERE key IN ('last_google_sync', 'last_classroom_sync') AND value <> ''`
  );
  const synced = new Set(rows.map(r => r.key));
  if (synced.has('last_google_sync')) {
    await recordOutcome('google', () => require('./google').syncAll(null));
  }
  await require('./bookmarks').syncIfUsed().catch(err => console.error('[sync] bookmarks:', err.message));
  if (synced.has('last_classroom_sync')) await syncClassroom(null);
  else await recordOutcome('classroom', () => require('./googleClassroom').syncImported());

  const { rows: sources } = await pool.query(
    'SELECT id FROM oneroster_sources WHERE is_active = true AND last_sync IS NOT NULL ORDER BY created_at'
  );
  for (const { id } of sources) await syncOneRoster(id);
  await refreshCombined();
}

module.exports = { recordOutcome, syncClassroom, syncOneRoster, dropMissingStudents, refreshCombined, runNightly };
