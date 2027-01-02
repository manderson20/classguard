// Deletes the activity that a test account left behind. The account stays.
//
//   docker compose exec api node src/scripts/clear-test-account.js test@example.org
//   ...the same with --yes at the end to really delete
//
// Without --yes it only counts. It works on student accounts only, one at a
// time, because there is no way to get this back.
require('dotenv').config();
const fs   = require('fs');
const path = require('path');
const { Pool } = require('pg');

const SCREENSHOT_DIR = path.resolve(process.env.SCREENSHOT_DIR || path.join(__dirname, '../../screenshots'));

const ACTIVITY = [
  ['browser_history',       'Browser history',      'user_id'],
  ['dns_logs',              'DNS log entries',      'user_id'],
  ['screenshots',           'Screenshots',          'student_id'],
  ['screen_time_intervals', 'Screen time entries',  'student_id'],
  ['app_use',               'App use',              'user_id'],
  ['mac_screen_locks',      'Mac screen locks',     'student_id'],
  ['mac_app_blocks',        'Mac app blocks',       'student_id'],
  ['staff_override_log',    'Override codes typed', 'student_id'],
  ['screen_lock_history',   'Screen lock history',  'student_id'],
  ['lesson_sign_in_log',    'My Lesson sign-ins',   'student_id'],
  ['ai_conversations',      'AI chats',             'user_id'],
  ['filter_bypass_alerts',  'Filter bypass alerts', 'student_id'],
  ['unblock_requests',      'Unblock requests',     'student_id'],
];
// A device that anything else still refers to, such as another student's
// history or a DHCP reservation, is only unlinked from the account.
const UNSHARED = `current_user_id = $1 AND NOT EXISTS (SELECT 1 FROM dns_logs x WHERE x.device_id = d.id AND x.user_id IS DISTINCT FROM $1)
  AND NOT EXISTS (SELECT 1 FROM browser_history x WHERE x.device_id = d.id AND x.user_id IS DISTINCT FROM $1)
  AND NOT EXISTS (SELECT 1 FROM screen_time_intervals x WHERE x.device_id = d.id AND x.student_id IS DISTINCT FROM $1)
  AND NOT EXISTS (SELECT 1 FROM dhcp_reservations x WHERE x.device_id = d.id)
  AND NOT EXISTS (SELECT 1 FROM dhcp_reservations_v6 x WHERE x.device_id = d.id)`;

async function clearTestAccount(pool, email, { confirm = false, log = console.log } = {}) {
  const client = await pool.connect();
  try {
    const { rows: [user] } = await client.query(
      'SELECT id, email, full_name, role FROM users WHERE lower(email) = lower($1)', [email]
    );
    if (!user) throw new Error(`No account with the address ${email}`);
    if (user.role !== 'student') throw new Error(`${user.email} is a ${user.role} account. This only works on student accounts.`);
    log(`${user.full_name} <${user.email}>`);

    await client.query('BEGIN');
    const { rows: files } = await client.query(
      'SELECT file_path FROM screenshots WHERE student_id = $1 AND file_path IS NOT NULL', [user.id]
    );
    const counts = {};
    for (const [table, label, column] of ACTIVITY) {
      const { rowCount } = await client.query(`DELETE FROM ${table} WHERE ${column} = $1`, [user.id]);
      counts[table] = rowCount;
      log(`  ${label}: ${rowCount}`);
    }
    counts.devices = (await client.query(`DELETE FROM devices d WHERE ${UNSHARED}`, [user.id])).rowCount;
    counts.unlinked = (await client.query('UPDATE devices SET current_user_id = NULL WHERE current_user_id = $1', [user.id])).rowCount;
    log(`  Device registrations: ${counts.devices}${counts.unlinked ? `, and ${counts.unlinked} shared with others that would only be unlinked` : ''}`);

    // The list of sites is everyone's, so only the student's name goes.
    counts.site_reviews = (await client.query('UPDATE site_reviews SET student_id = NULL WHERE student_id = $1', [user.id])).rowCount;
    log(`  Sites in Site Review that name the student: ${counts.site_reviews}. The sites stay, without the name`);

    // The count is a real delete that gets rolled back, so both runs agree.
    if (!confirm) {
      await client.query('ROLLBACK');
      log('Nothing was deleted. Run it again with --yes to delete these.');
      return counts;
    }
    await client.query('COMMIT');
    for (const { file_path } of files) {
      const file = path.resolve(SCREENSHOT_DIR, file_path);
      if (file.startsWith(SCREENSHOT_DIR + path.sep)) fs.rmSync(file, { force: true });
    }
    log('Deleted.');
    return counts;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

if (require.main === module) {
  const args  = process.argv.slice(2);
  const email = args.find(a => !a.startsWith('--'));
  if (!email) {
    console.error('Usage: node src/scripts/clear-test-account.js <student email> [--yes]');
    process.exit(1);
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  clearTestAccount(pool, email, { confirm: args.includes('--yes') })
    .catch(err => { console.error(err.message); process.exitCode = 1; })
    .finally(() => pool.end());
}

module.exports = { clearTestAccount };
