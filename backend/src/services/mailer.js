const nodemailer = require('nodemailer');
const { query } = require('../db');

// SMTP credentials live in the settings table (DB-backed, UI-editable),
// never .env — same convention as every other integration in this project.
async function getSmtpSettings() {
  const { rows } = await query(
    `SELECT key, value FROM settings WHERE key IN
     ('smtp_host','smtp_port','smtp_secure','smtp_user','smtp_password','smtp_from','safety_alert_emails')`
  );
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
}

async function sendMail({ to, subject, text, html, attachments }) {
  const cfg = await getSmtpSettings();
  if (!cfg.smtp_host) return { sent: false, reason: 'SMTP not configured' };

  const transport = nodemailer.createTransport({
    host:   cfg.smtp_host,
    port:   parseInt(cfg.smtp_port, 10) || 587,
    secure: cfg.smtp_secure === 'true',
    auth:   cfg.smtp_user ? { user: cfg.smtp_user, pass: cfg.smtp_password } : undefined,
  });

  const { accepted, rejected = [] } = await transport.sendMail({
    from: cfg.smtp_from || cfg.smtp_user,
    to,
    subject,
    text,
    html,
    attachments,
  });
  return { sent: true, ...(accepted && rejected.length ? { rejected } : {}) };
}

async function toSchoolThenDistrict(kind, studentId, refId, mail) {
  const recipients = require('./safetyRecipients');
  return recipients.deliver({ kind, studentId, refId, mail, district: await recipients.districtList() });
}

async function sendSafetyAlert({ studentId, studentName, category, riskScore, url, screenshotId }) {
  const subject = `[ClassHawk] Urgent safety alert — ${category} (risk ${riskScore})`;
  const text =
    `A high-severity safety event was just captured for ${studentName || 'a student'}.\n\n` +
    `Category: ${category}\nRisk score: ${riskScore}/100\nPage: ${url}\n\n` +
    `Review it now in ClassHawk under Screenshots (incident ${screenshotId}).`;

  return toSchoolThenDistrict('safety', studentId, screenshotId, { subject, text });
}

// Something a student typed or searched for (services/concerns.js). Without what it was.
async function sendConcernAlert({ alertId, studentId, studentName, source, host, again }) {
  const who = studentName || 'A student';
  const { siteAddress } = require('./siteAddress');
  return toSchoolThenDistrict('safety', studentId, alertId, {
    subject: `[ClassHawk] Urgent safety alert — possible self-harm — ${who}${again ? ' (more since the last email)' : ''}`,
    text:
      `${who} ${again ? 'set off another match on an alert that is still open' : 'typed or searched for something that may be a sign of self-harm'}.\n\n` +
      `Where: ${source}${host ? `, ${host}` : ''}\n\n` +
      `Sign in to read it:\n${await siteAddress()}/admin/screenshots?alert=${alertId}\n\n` +
      'The match comes from fixed words and phrases, so it can be wrong. ClassHawk also misses things: no alert doesn\'t mean that a student is safe. ' +
      'If someone may be in danger now, call 911 and follow your crisis procedures.',
  });
}

async function sendFilterBypassAlert({ alertId, studentId, studentName, deviceName, ipAddress }) {
  const subject = `[ClassHawk] Possible filter bypass — ${studentName || 'a student'}`;
  const text =
    `${studentName || 'A student'}'s Chromebook has been connected to school WiFi for several minutes ` +
    `but has generated no web traffic through ClassHawk's filter (IP ${ipAddress}, device ${deviceName || 'unknown'}).\n\n` +
    `This usually means the filter has been circumvented — a different DNS server, a VPN, or similar. ` +
    `Review it now in ClassHawk under Filter Bypass Alerts.`;

  return toSchoolThenDistrict('filter_bypass', studentId, alertId, { subject, text });
}

// Fleet cross-sync report / monthly digest -- IT infrastructure, superadmins
// only, never the safety list.
async function superadminRecipients() {
  const { rows } = await query(`SELECT email FROM users WHERE role = 'superadmin'`);
  return rows.map(a => a.email).filter(Boolean);
}

async function sendFleetSyncReport(report) {
  const { formatReportText } = require('./fleetSyncLogic');
  const recipients = await superadminRecipients();
  if (!recipients.length) return { sent: false, reason: 'no superadmin recipients' };
  const c = report.counts || {};
  const problems = (report.health || []).some(h => h.level === 'error') || (c.errors || 0) > 0;
  const bits = [];
  if (c.created) bits.push(`${c.created} created`);
  if (c.aupFilled + c.aupCorrected) bits.push(`${c.aupFilled + c.aupCorrected} AUP dates`);
  if (c.googleTagsWritten + c.mosyleTagsWritten) bits.push(`${c.googleTagsWritten + c.mosyleTagsWritten} asset tags`);
  if (c.needsReview) bits.push(`${c.needsReview} need review`);
  const subject = `[ClassHawk] Fleet sync${problems ? ' PROBLEM' : ''}: ${bits.join(', ') || 'no changes'}`;
  return sendMail({ to: recipients.join(','), subject, text: formatReportText(report) });
}

async function sendFleetMonthlyDigest(totals, latestReport) {
  const { formatReportText } = require('./fleetSyncLogic');
  const recipients = await superadminRecipients();
  if (!recipients.length) return { sent: false, reason: 'no superadmin recipients' };
  const t = totals || {};
  const lines = [
    'Fleet cross-sync, last month (nightly runs):',
    '',
    `Runs:                    ${t.runs || 0}${t.runs_with_errors ? ` (${t.runs_with_errors} with errors)` : ''}`,
    `Created in Snipe-IT:     ${t.created || 0}`,
    `AUP dates filled:        ${t.aup_filled || 0}`,
    `AUP dates corrected:     ${t.aup_corrected || 0}`,
    `Google asset IDs written:${String(t.google || 0).padStart(4)}`,
    `Mosyle asset tags written:${String(t.mosyle || 0).padStart(3)}`,
  ];
  if (!t.runs) lines.push('', 'No nightly run was recorded. Check RUN_CRON_JOBS and the API log for "[fleet-nightly]".');
  if (latestReport) lines.push('', '--- Latest run ---', formatReportText(latestReport));
  return sendMail({ to: recipients.join(','), subject: '[ClassHawk] Fleet sync monthly digest', text: lines.join('\n') });
}

module.exports = { sendMail, sendSafetyAlert, sendConcernAlert, sendFilterBypassAlert, sendFleetSyncReport, sendFleetMonthlyDigest, getSmtpSettings };
