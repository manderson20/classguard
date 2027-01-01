// How long someone can leave the keyboard, mouse or trackpad alone before screen
// time and app use stop counting. One setting for every type of device. Sleep, a
// closed lid and a locked screen always stop the count at once.
const { query } = require('../db');

const KEY     = 'screen_time_idle_minutes';
const CHOICES = [5, 10, 15, 20, 30];
const DEFAULT = 10;
// While a video, a call or a presentation keeps the display on.
const WATCHING_MINUTES = 120;

async function getIdleMinutes() {
  const { rows } = await query('SELECT value FROM settings WHERE key = $1', [KEY]);
  const minutes = Number(rows[0]?.value);
  return CHOICES.includes(minutes) ? minutes : DEFAULT;
}

async function setIdleMinutes(minutes, user) {
  const before = await getIdleMinutes();
  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [KEY, String(minutes)]
  );
  if (before !== minutes) {
    await query(
      `INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, 'screen_time_idle', 'settings', $2)`,
      [user.userId, JSON.stringify({ before, minutes })]
    );
  }
}

module.exports = { CHOICES, WATCHING_MINUTES, getIdleMinutes, setIdleMinutes };
