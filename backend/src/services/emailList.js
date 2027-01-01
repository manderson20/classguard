// A setting that holds email addresses, separated with commas.
const { query } = require('../db');

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
const MAX_EMAILS = 20;
const fail = message => Object.assign(new Error(message), { status: 400 });

async function get(key) {
  const { rows } = await query('SELECT value FROM settings WHERE key = $1', [key]);
  return (rows[0]?.value || '').split(',').map(e => e.trim()).filter(Boolean);
}

function clean(emails) {
  if (!Array.isArray(emails)) throw fail('emails must be a list');
  const list = [...new Set(emails.map(e => String(e).trim()).filter(Boolean))];
  const wrong = list.find(e => !EMAIL.test(e));
  if (wrong) throw fail(`"${wrong.slice(0, 100)}" isn't an email address`);
  if (list.length > MAX_EMAILS) throw fail(`At most ${MAX_EMAILS} addresses`);
  return list;
}

async function set(key, emails) {
  const list = clean(emails);
  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [key, list.join(',')]);
  return list;
}

module.exports = { get, set, clean };
