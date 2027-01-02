// Emails about a possible sign of self-harm until someone starts on it: "Nobody
// has responded" 30 and 60 minutes after the alert, then every hour while school
// is on, and each morning. Also one email each morning about what waits for
// review. Starting means the same as everywhere: a status or a person.
const { query } = require('../db');
const schoolTime = require('./schoolTime');
const alertHistory = require('./alertHistory');

const MORNING = '07:30';
const RETRY_MINUTES = 5;
const WAITING = "trigger = 'concern' AND status = 'new' AND assigned_to IS NULL";
const MINUTE = 60_000;

// From the first bell to the last one today, on any schedule. Without schedules,
// 08:00 to 16:00 on weekdays. Null on a day without school.
async function schoolDay(day) {
  const { rows: [r] } = await query(
    `SELECT to_char(MIN(start_time) FILTER (WHERE $1 = ANY(days_of_week)), 'HH24:MI') AS from,
            to_char(MAX(end_time) FILTER (WHERE $1 = ANY(days_of_week)), 'HH24:MI') AS to,
            COUNT(*)::int AS periods FROM bell_schedule_periods`, [day]);
  if (r.from) return { from: r.from, to: r.to };
  return !r.periods && day >= 1 && day <= 5 ? { from: '08:00', to: '16:00' } : null;
}

// The next one is due an hour from now during school, or else in the morning.
async function nextAfter(now) {
  const zone = await schoolTime.getTimeZone();
  const inAnHour = new Date(now.getTime() + 60 * MINUTE);
  const then = schoolTime.clock(inAnHour, zone);
  const hours = await schoolDay(then.day);
  if (hours && then.time >= hours.from && then.time <= hours.to) return inAnHour;
  const { rows: [{ at }] } = await query(
    `SELECT MIN(m) AS at FROM (SELECT ((($1::timestamptz AT TIME ZONE $2)::date + n) + $3::time) AT TIME ZONE $2 AS m FROM generate_series(0, 1) n) d
     WHERE m > $1`, [now, zone, MORNING]);
  return at;
}

const ago = (from, now) => {
  const minutes = Math.max(1, Math.round((now - new Date(from)) / MINUTE));
  if (minutes < 100) return minutes === 1 ? '1 minute' : `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours` : `${Math.round(hours / 24)} days`;
};

async function everyone(studentId) {
  const recipients = require('./safetyRecipients');
  const school = await recipients.schoolPeople('safety', studentId).catch(() => ({ emails: [] }));
  const seen = new Set();
  return [...school.emails, ...await recipients.districtList()].filter(e => !seen.has(e.toLowerCase()) && seen.add(e.toLowerCase()));
}

// Every minute, on the server that runs the jobs.
async function sendDue(now = new Date()) {
  const { rows } = await query(
    `UPDATE screenshots s SET followup_at = $1::timestamptz + INTERVAL '${RETRY_MINUTES} minutes'
     FROM (SELECT id FROM screenshots WHERE followup_at <= $1 AND ${WAITING} FOR UPDATE SKIP LOCKED) due
     WHERE s.id = due.id
     RETURNING s.id, s.student_id, s.followups,
       (SELECT MIN(e.created_at) FROM safety_alert_events e WHERE e.screenshot_id = s.id AND e.kind = 'urgent') AS since, s.alerted_at`, [now]);
  const { siteAddress } = require('./siteAddress');
  for (const alert of rows) {
    const since = alert.since || alert.alerted_at;
    const { rows: [student] } = await query('SELECT COALESCE(full_name, email) AS name FROM users WHERE id = $1', [alert.student_id]);
    const who = student?.name || 'A student';
    const result = await alertHistory.send(alert.id, 'nobody', await everyone(alert.student_id), {
      subject: `[ClassHawk] Nobody has responded — possible self-harm — ${who}`,
      text:
        `Nobody has started on this alert. It came in ${ago(since, now)} ago.\n\n` +
        `${who} typed or searched for something that may be a sign of self-harm.\n\n` +
        `Sign in to read it, and click Start Review to stop these emails:\n${await siteAddress()}/admin/screenshots?alert=${alert.id}\n\n` +
        'The match comes from fixed words and phrases, so it can be wrong. If someone may be in danger now, call 911 and follow your crisis procedures.',
    });
    // Nobody got it: again in a few minutes.
    if (!result.sent) continue;
    const n = alert.followups + 1;
    const next = n === 1 ? new Date(Math.max(new Date(since).getTime() + 60 * MINUTE, now.getTime() + 15 * MINUTE)) : await nextAfter(now);
    await query('UPDATE screenshots SET followups = $2, followup_at = $3 WHERE id = $1', [alert.id, n, next]);
  }
  return rows.length;
}

// Once each morning. Each person hears about their own schools in one email, and
// the district list about students whose school has nobody.
async function remindReview() {
  const recipients = require('./safetyRecipients');
  const { rows } = await query(`SELECT id, student_id FROM screenshots WHERE ${WAITING} AND followup_at IS NULL AND alerted_at IS NULL`);
  if (!rows.length) return 0;
  const lists = new Map(); // address -> alerts
  const district = await recipients.districtList();
  for (const alert of rows) {
    const { emails } = await recipients.schoolPeople('safety', alert.student_id);
    for (const e of (emails.length ? emails : district).map(x => x.toLowerCase())) lists.set(e, [...lists.get(e) || [], alert.id]);
  }
  const { siteAddress } = require('./siteAddress');
  const link = `${await siteAddress()}/admin/screenshots?trigger=concern&status=new`;
  for (const [address, ids] of lists) {
    const many = ids.length === 1 ? '1 alert is' : `${ids.length} alerts are`;
    const mail = {
      subject: `[ClassHawk] ${many} waiting for review`,
      text: `${many} waiting under Screenshots. A student typed or searched for something that may be a sign that they aren't well, but it wasn't clear enough to be urgent.\n\nSign in to read ${ids.length === 1 ? 'it' : 'them'}:\n${link}\n\n` +
        'This email comes each morning until someone starts on each one.',
    };
    let result;
    try { result = await require('./mailer').sendMail({ to: address, ...mail }); } catch (err) { result = { sent: false, reason: err.message }; }
    for (const id of ids) await alertHistory.noteEmail(id, 'review', [address], result);
  }
  return lists.size;
}

module.exports = { MORNING, WAITING, schoolDay, nextAfter, sendDue, remindReview };
