// Which account a person from Google or OneRoster belongs to. Their id there
// decides, because an address can change or go to someone else.
const { pool } = require('../db');

const audit = (action, accountId, details) => pool.query(
  `INSERT INTO audit_log (action, target_type, target_id, details) VALUES ($1, 'user', $2, $3)`,
  [action, accountId, JSON.stringify(details)]
).catch(err => console.error('[people] audit log:', err.message));

const ownGoogleId = account => !!account.google_id && !account.google_id.startsWith('local:');

// The address to save someone from Google under, so that "ON CONFLICT (email)"
// finds their account. Google gives an address to one person at a time, so it
// moves with them, and an account that still has it from before gives it up
// without going to the new person. problem says when they keep their old one.
async function googleAddress(googleId, email) {
  if (!googleId) return { email, problem: null };
  const { rows } = await pool.query(
    'SELECT id, email, full_name, google_id FROM users WHERE google_id = $1 OR lower(email) = lower($2) ORDER BY email = $2 DESC',
    [googleId, email]
  );
  const own    = rows.find(r => r.google_id === googleId);
  const holder = rows.find(r => r !== own);
  if (holder && ownGoogleId(holder)) {
    await pool.query(
      `UPDATE users SET email = 'former-' || left(id::text, 8) || '.' || email, updated_at = NOW() WHERE id = $1`,
      [holder.id]
    );
    await audit('account_address_given_up', holder.id, { address: holder.email, now_used_by_google_id: googleId });
  } else if (holder && own) {
    return {
      email: own.email,
      problem: `${own.email} is now ${email} in Google, but another ClassGuard account (${holder.full_name || 'no name'}) has that address. They keep ${own.email} here.`,
    };
  }
  const account = own || (holder && !ownGoogleId(holder) ? holder : null);
  if (account && account.email !== email) {
    await pool.query('UPDATE users SET email = $2, updated_at = NOW() WHERE id = $1', [account.id, email]);
    await audit('account_address_changed', account.id, { from: account.email, to: email });
  }
  return { email, problem: null };
}

// The same for OneRoster, where several people can share an address. othersIds
// are the ids in the sync. Google decides the address of whoever has an account
// there.
async function rosterAddress(sourcedId, email, othersIds) {
  const { rows } = await pool.query(
    `SELECT id, email, google_id, oneroster_sourced_id FROM users
     WHERE oneroster_sourced_id = $1 OR lower(email) = lower($2) ORDER BY email = $2 DESC`,
    [sourcedId, email]
  );
  const own    = rows.find(r => r.oneroster_sourced_id === sourcedId);
  const holder = rows.find(r => r !== own);
  if (own) {
    if (!email || ownGoogleId(own) || own.email === email) return { email: own.email, problem: null };
    if (holder) return { email: own.email, problem: `${own.email} is now ${email} in OneRoster, but another account has that address. They keep ${own.email} here.` };
    await pool.query('UPDATE users SET email = $2, updated_at = NOW() WHERE id = $1', [own.id, email]);
    await audit('account_address_changed', own.id, { from: own.email, to: email });
    return { email, problem: null };
  }
  if (!email) return { email: null, problem: `${sourcedId} has no email address in OneRoster, so they were skipped.` };
  if (holder && othersIds.has(holder.oneroster_sourced_id)) {
    return { email: null, problem: `${email} belongs to more than one person in OneRoster. ${sourcedId} was skipped.` };
  }
  return { email: holder ? holder.email : email, problem: null };
}

// Saves one person or group. When the database refuses their data, notes it and returns
// null, so that the others still sync. Anything else, such as a lost
// connection, still stops the sync.
async function saveRecord(problems, who, save) {
  try {
    return await save();
  } catch (err) {
    if (!/^2[23]/.test(err.code || '')) throw err;
    problems.push(`${who} was skipped: ${err.detail || err.message}`);
    return null;
  }
}

// One message for the page, or null. All of them go in the audit log.
async function report(problems) {
  const all = [...new Set(problems)];
  if (!all.length) return null;
  for (const problem of all) {
    console.warn('[people]', problem);
    await audit('sync_record_problem', null, { problem });
  }
  const more = all.length > 5 ? ` And ${all.length - 5} more, in the server's log.` : '';
  return `Everything else is up to date, but ${all.length === 1 ? '1 record needs' : `${all.length} records need`} a look. ${all.slice(0, 5).join(' ')}${more}`;
}

module.exports = { googleAddress, rosterAddress, saveRecord, report };
