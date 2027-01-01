// The filtering report made and emailed every month, as proof for E-Rate audits
// that the filter was working. Checked every morning instead of only on the 1st,
// so a server that was off that day, or an email that failed, is caught up on.
// There is no way to delete one: see migration 203.
const { query } = require('../db');
const { runReport } = require('./reports');
const { sendMail } = require('./mailer');
const schoolTime = require('./schoolTime');

const KEY   = 'filtering_report_emails';
const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_EMAILS = 20;
const fail = (status, message) => Object.assign(new Error(message), { status });

async function getEmails() {
  const { rows } = await query('SELECT value FROM settings WHERE key = $1', [KEY]);
  return (rows[0]?.value || '').split(',').filter(Boolean);
}

// An empty list turns the monthly report off.
async function setEmails(emails) {
  if (!Array.isArray(emails)) throw fail(400, 'emails must be a list');
  const clean = [...new Set(emails.map(e => String(e).trim()).filter(Boolean))];
  const wrong = clean.find(e => !EMAIL.test(e));
  if (wrong) throw fail(400, `"${wrong.slice(0, 100)}" isn't an email address`);
  if (clean.length > MAX_EMAILS) throw fail(400, `At most ${MAX_EMAILS} addresses`);
  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [KEY, clean.join(',')]);
  // Off means nothing is waiting to be sent, so Zabbix has nothing to warn about.
  if (!clean.length) await query('UPDATE filtering_reports SET email_error = NULL');
  return clean;
}

function lastMonth(date) {
  const [year, month] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
}
function bounds(month) {
  const [year, m] = month.split('-').map(Number);
  return [`${month}-01`, new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10)];
}
const title = month => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// The first one made for a month stays: later, lookups may have been cleaned up.
async function make(month) {
  const { rows: [known] } = await query('SELECT * FROM filtering_reports WHERE month = $1', [month]);
  if (known) return known;
  const [first, last] = bounds(month);
  const from = await schoolTime.dayEdge(first);
  const to   = await schoolTime.dayEdge(last, { end: true });
  const { summary, pdfBuffer } = await runReport('dns_filtering', { from, to });
  await query(
    `INSERT INTO filtering_reports (month, summary, pdf_base64) VALUES ($1, $2, $3) ON CONFLICT (month) DO NOTHING`,
    [month, JSON.stringify(summary), pdfBuffer.toString('base64')]);
  return (await query('SELECT * FROM filtering_reports WHERE month = $1', [month])).rows[0];
}

function message({ month, summary: s }) {
  const blocked = s.blocked + s.pages_blocked_in_chrome;
  return [
    `The ClassGuard filtering report for ${title(month)} is attached.`, '',
    `Days with filter activity: ${s.active_days} of ${s.days}`,
    `Lookups checked: ${s.total_queries.toLocaleString('en-US')}`,
    `Blocked: ${blocked.toLocaleString('en-US')}`,
    ...(s.passive ? [`Would have been blocked, but Passive Mode was on: ${s.passive.toLocaleString('en-US')}`] : []), '',
    'Please keep this report. Schools that get E-Rate discounts have to keep proof for at least 10 years that their filter was working. ClassGuard keeps a copy under Reports.',
  ].join('\n');
}

async function send(report, emails) {
  let error = null;
  try {
    const result = await sendMail({
      to: emails.join(','), subject: `[ClassGuard] Filtering report for ${title(report.month)}`, text: message(report),
      attachments: [{ filename: `filtering-report-${report.month}.pdf`, content: Buffer.from(report.pdf_base64, 'base64'), contentType: 'application/pdf' }],
    });
    if (!result.sent) error = result.reason === 'SMTP not configured' ? 'Email isn\'t set up yet. Add a mail server under Settings.' : result.reason;
  } catch (err) { error = err.message || 'Unknown error'; }
  await query(
    `UPDATE filtering_reports SET email_tried_at = NOW(), email_error = $2::text,
            emailed_at = CASE WHEN $2::text IS NULL THEN NOW() ELSE emailed_at END,
            emailed_to = CASE WHEN $2::text IS NULL THEN $3 ELSE emailed_to END
     WHERE month = $1`, [report.month, error?.slice(0, 500) ?? null, emails.join(', ')]);
  if (error) console.error(`[filtering-report] ${report.month} not emailed: ${error}`);
  return { month: report.month, sent: !error, error };
}

const currentMonth = async () => lastMonth(schoolTime.clock(new Date(), await schoolTime.getTimeZone()).date);

// Every morning. Also sends older ones whose email failed.
async function runMonthly() {
  const emails = await getEmails();
  if (!emails.length) return [];
  await make(await currentMonth());
  const { rows } = await query('SELECT * FROM filtering_reports WHERE emailed_at IS NULL ORDER BY month');
  const results = [];
  for (const report of rows) results.push(await send(report, emails));
  return results;
}

async function sendNow() {
  const emails = await getEmails();
  if (!emails.length) throw fail(400, 'Add an email address first');
  return send(await make(await currentMonth()), emails);
}

async function overview() {
  const [emails, { rows: reports }] = await Promise.all([getEmails(), query(
    `SELECT month, summary, generated_at, emailed_at, emailed_to, email_error, email_tried_at
     FROM filtering_reports ORDER BY month DESC`)]);
  return { emails, reports: reports.map(r => ({ ...r, title: title(r.month) })) };
}

async function pdf(month) {
  if (!MONTH.test(month)) return null;
  const { rows } = await query('SELECT pdf_base64 FROM filtering_reports WHERE month = $1', [month]);
  return rows[0] ? Buffer.from(rows[0].pdf_base64, 'base64') : null;
}

module.exports = { lastMonth, bounds, setEmails, runMonthly, sendNow, overview, pdf };
