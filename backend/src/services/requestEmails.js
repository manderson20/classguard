// Emails about requests that are waiting: unblock requests and Penalty Box
// requests. The first one goes out within a minute. After an email, requests are
// collected for the next one, so a whole class asking at once is two emails and
// not thirty.
const { createHash } = require('crypto');
const { query } = require('../db');
const redis = require('../redis');
const emailList = require('./emailList');
const mailer = require('./mailer');

const WAIT_S = 10 * 60;

// emailsKey, errorKey: settings. waitKey: Redis. table: has emailed_at.
// waiting(): the requests nobody was emailed about. compose(rows): { subject, text }.
// peopleFor(row): addresses that get this one instead of the chosen list, if any.
function requestEmails({ name, emailsKey, errorKey, waitKey, table, waiting, compose, peopleFor = async () => [] }) {
  const saveError = error => query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [errorKey, error ? error.slice(0, 500) : '']);
  const done = rows => query(`UPDATE ${table} SET emailed_at = NOW() WHERE id = ANY($1)`, [rows.map(r => r.id)]);
  // People who get the same requests share an email and its wait.
  const groupOf = to => to.map(e => e.toLowerCase()).sort().join(',');
  const waitFor = to => `${waitKey}:${createHash('sha256').update(groupOf(to)).digest('hex')}`;

  async function send(to, rows) {
    try {
      const result = await mailer.sendMail({ to: to.join(','), ...await compose(rows) });
      if (result.sent) return null;
      return result.reason === 'SMTP not configured' ? 'Email isn\'t set up yet. Add a mail server under Settings.' : result.reason;
    } catch (err) { return err.message || 'Unknown error'; }
  }

  // Every minute.
  async function emailNew() {
    const rows = await waiting();
    if (!rows.length) return { sent: false, requests: 0 };
    const chosen = await emailList.get(emailsKey);
    const groups = new Map();
    for (const row of rows) {
      const own = await peopleFor(row);
      const to = own.length ? own : chosen;
      const key = groupOf(to);
      if (!groups.has(key)) groups.set(key, { to, rows: [] });
      groups.get(key).rows.push(row);
    }

    let sent = 0, error = null, held = false;
    for (const g of groups.values()) {
      // Nobody to tell. An address added later only gets requests from then on.
      if (!g.to.length) { await done(g.rows); continue; }
      if (await redis.exists(waitFor(g.to))) { held = true; continue; }
      await redis.set(waitFor(g.to), '1', 'EX', WAIT_S);
      const problem = await send(g.to, g.rows);
      if (problem) { error = problem; console.error(`[${name}] new requests not emailed: ${problem}`); continue; }
      await done(g.rows);
      sent += g.rows.length;
    }
    // One group's success doesn't hide that another is still waiting for a retry.
    if (error || (sent && !held)) await saveError(error);
    return { sent: sent > 0, error, requests: sent };
  }

  async function getSettings() {
    const [emails, { rows }] = await Promise.all([emailList.get(emailsKey), query('SELECT value FROM settings WHERE key = $1', [errorKey])]);
    return { emails, error: rows[0]?.value || null };
  }

  async function setEmails(emails) {
    const before = await emailList.get(emailsKey);
    await emailList.set(emailsKey, emails);
    // Turned on just now: not the requests that are already on the page.
    if (!before.length) for (const row of await waiting()) if (!(await peopleFor(row)).length) await done([row]);
    await saveError(null);
    await redis.del(waitFor(await emailList.get(emailsKey)));
    return getSettings();
  }

  return { emailNew, getSettings, setEmails };
}

module.exports = { requestEmails };
