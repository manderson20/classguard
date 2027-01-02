// Who gets the email about a safety alert. The people chosen for the student's
// own school hear first. The district list hears after a wait, and only if
// nobody has started on the alert by then. Without people for that school, the
// district list hears right away.
// The same people can get the emails about Penalty Box and unblock requests, which are
// sent by services/penaltyRequests.js and unblockNotices.js and have no wait.
const { query } = require('../db');
const mailer = require('./mailer');
const alertHistory = require('./alertHistory');
const emailList = require('./emailList');

const DELAY_KEY = 'safety_alert_delay_minutes';
const DELAYS = [0, 5, 15, 30, 60];
const DEFAULT_DELAY = 15;
const GIVE_UP = '1 day'; // when the mail server keeps failing

// started: someone is on it. page: the permission that opens it.
const KINDS = {
  safety: {
    page: 'screenshots.view',
    started: "SELECT 1 FROM screenshots WHERE id = $1 AND (status <> 'new' OR assigned_to IS NOT NULL)",
    exists: 'SELECT 1 FROM screenshots WHERE id = $1',
  },
  ai_chats: {
    page: 'ai_chats.view',
    started: "SELECT 1 FROM ai_conversations WHERE id = $1 AND status <> 'new'",
    exists: 'SELECT 1 FROM ai_conversations WHERE id = $1',
  },
  filter_bypass: {
    page: 'safety_alerts.view',
    started: "SELECT 1 FROM filter_bypass_alerts WHERE id = $1 AND status <> 'open'",
    exists: 'SELECT 1 FROM filter_bypass_alerts WHERE id = $1',
  },
  // Not sent from here:
  penalty_box: { page: 'penalty_box_requests.view' },
  unblock_requests: { page: 'unblock_requests.view' },
};
const NAMES = Object.keys(KINDS);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

async function getDelay() {
  const { rows } = await query('SELECT value FROM settings WHERE key = $1', [DELAY_KEY]);
  const n = rows[0] ? Number(rows[0].value) : DEFAULT_DELAY;
  return DELAYS.includes(n) ? n : DEFAULT_DELAY;
}

async function setDelay(minutes) {
  if (!DELAYS.includes(minutes)) throw fail(`The wait must be one of ${DELAYS.join(', ')} minutes`);
  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [DELAY_KEY, String(minutes)]);
}

const districtList = () => emailList.get('safety_alert_emails');

async function schoolPeople(kind, studentId) {
  if (!studentId) return { emails: [], schools: [] };
  return peopleOf(kind, 'SELECT school_id FROM user_schools WHERE user_id = $1', studentId);
}
const classPeople = (kind, classId) => peopleOf(kind, 'SELECT school_id FROM classes WHERE id = $1', classId);

async function peopleOf(kind, schools, id) {
  const { rows } = await query(
    `SELECT DISTINCT p.email, s.name FROM school_alert_people p
     JOIN schools s ON s.id = p.school_id AND s.is_active
     WHERE p.${kind} AND s.id IN (${schools})`, [id]);
  const emails = rows.map(r => r.email).filter((e, i, all) => all.findIndex(x => same(x, e)) === i);
  return { emails, schools: [...new Set(rows.map(r => r.name))] };
}

const wait = (kind, refId, recipients, mail, reason, minutes) => query(
  `INSERT INTO safety_alerts_waiting (kind, ref_id, recipients, subject, body, reason, due_at)
   VALUES ($1, $2, $3, $4, $5, $6, NOW() + make_interval(mins => $7)) RETURNING id`,
  [kind, refId, recipients, mail.subject, mail.text, reason, minutes]).then(r => r.rows[0].id);

// mail is { subject, text }. district is a list of addresses.
async function deliver({ kind, studentId, refId, district, mail }) {
  if (!KINDS[kind]?.started) throw new Error(`unknown alert kind ${kind}`);
  const all = async (to) => {
    if (kind === 'safety') return alertHistory.send(refId, 'first', to, mail);
    return to.length ? mailer.sendMail({ to: to.join(','), ...mail }) : { sent: false, reason: 'no recipients' };
  };

  // Whatever goes wrong with the schools, the district list still has to hear.
  let school = { emails: [], schools: [] };
  try { school = await schoolPeople(kind, studentId); } catch (err) { console.error('[safety-alert] school lookup failed:', err.message); }
  const rest = district.filter(e => !school.emails.some(x => same(x, e)));
  const minutes = school.emails.length && rest.length ? await getDelay() : 0;
  if (!minutes) return all([...school.emails, ...rest]);

  // Saved before the school's email goes out, so a restart can't lose it.
  const names = school.schools.join(' and ');
  const waitingId = await wait(kind, refId, rest, mail,
    `You're getting this because nobody has started on it ${minutes} minutes after ${names} was told.`, minutes);
  let result;
  try { result = await all(school.emails); } catch (err) { result = { sent: false, reason: err.message }; }
  if (!result.sent) {
    console.error('[safety-alert] email to the school failed:', result.reason);
    await query('UPDATE safety_alerts_waiting SET due_at = NOW(), reason = $2 WHERE id = $1',
      [waitingId, `The email to ${names} couldn't be sent, so nobody there may know yet.`]);
    await sendWaiting(waitingId);
  }
  return result;
}

// Every minute: the district list hears about what nobody has started on.
async function sendWaiting(onlyId = null) {
  await query(`DELETE FROM safety_alerts_waiting WHERE due_at < NOW() - INTERVAL '${GIVE_UP}'`);
  // Pushed ahead while sending, so that no one else sends it too. A failure is
  // tried again then.
  const { rows } = await query(
    `UPDATE safety_alerts_waiting w SET due_at = NOW() + INTERVAL '2 minutes'
     FROM (SELECT id, due_at FROM safety_alerts_waiting
           WHERE due_at <= NOW() AND ($1::uuid IS NULL OR id = $1) FOR UPDATE SKIP LOCKED) due
     WHERE w.id = due.id RETURNING w.*`, [onlyId]);
  for (const row of rows) {
    const kind = KINDS[row.kind];
    const started = (await query(kind.started, [row.ref_id])).rowCount > 0;
    const gone = (await query(kind.exists, [row.ref_id])).rowCount === 0;
    if (!started && !gone) {
      try {
        const mail = { subject: row.subject, text: `${row.reason}\n\n${row.body}` };
        const result = row.kind === 'safety' ? await alertHistory.send(row.ref_id, 'district', row.recipients, mail)
          : await mailer.sendMail({ to: row.recipients.join(','), ...mail });
        if (!result.sent) throw new Error(result.reason);
      } catch (err) {
        console.error('[safety-alert] email to the district list failed, trying again:', err.message);
        continue;
      }
    }
    await query('DELETE FROM safety_alerts_waiting WHERE id = $1', [row.id]);
  }
}

// What the Safety Alerts page shows.
async function overview() {
  const [{ rows: schools }, { rows: people }, { rows: [n] }, delay] = await Promise.all([
    query('SELECT id, name, ou_prefixes FROM schools WHERE is_active ORDER BY name'),
    query(`SELECT p.*, u.id AS user_id, u.full_name FROM school_alert_people p
           LEFT JOIN users u ON lower(u.email) = lower(p.email) ORDER BY p.email`),
    query(`SELECT COUNT(*)::int AS n FROM users u WHERE role = 'student' AND is_active IS NOT FALSE AND NOT EXISTS
             (SELECT 1 FROM user_schools us JOIN schools s ON s.id = us.school_id AND s.is_active WHERE us.user_id = u.id)`),
    getDelay(),
  ]);
  const { getAccess } = require('./permissions');
  // A role can be limited to some schools or OUs (services/places.js).
  const inPlaces = (limit, school) => !!limit && (limit.schools.includes(school.id)
    || (school.ou_prefixes.length > 0 && school.ou_prefixes.every(p => limit.ous.some(ou => p === ou || p.startsWith(`${ou}/`)))));
  const list = await Promise.all(people.map(async p => {
    const access = p.user_id ? await getAccess(p.user_id) : null;
    const open = key => !!access?.active && (access.role === 'superadmin' || access.permissions.includes(key)
      || inPlaces(access.limits?.[key], schools.find(s => s.id === p.school_id) || { ou_prefixes: [] }));
    return {
      school_id: p.school_id, email: p.email, name: p.full_name || null,
      ...Object.fromEntries(NAMES.map(k => [k, p[k]])),
      // Alerts they get by email without being able to open the page behind them.
      cannot_open: NAMES.filter(k => p[k] && !open(KINDS[k].page)),
    };
  }));
  return {
    delay_minutes: delay, delays: DELAYS, students_without_school: n.n,
    schools: schools.map(({ ou_prefixes: _ous, ...s }) => ({ ...s, people: list.filter(p => p.school_id === s.id).map(({ school_id: _s, ...p }) => p) })),
  };
}

// How many of the schools have someone for this kind.
async function coverage(kind) {
  const { rows: [n] } = await query(
    `SELECT COUNT(*)::int AS schools, COUNT(*) FILTER (WHERE EXISTS
       (SELECT 1 FROM school_alert_people p WHERE p.school_id = s.id AND p.${kind}))::int AS schools_with_people
     FROM schools s WHERE s.is_active`);
  return n;
}

async function setPeople(schoolId, people) {
  if (!Array.isArray(people)) throw fail('people must be a list');
  const emails = emailList.clean(people.map(p => p?.email || ''));
  if (emails.length !== people.length) throw fail('Each person needs a different email address');
  if (emails.some((e, i) => emails.findIndex(x => same(x, e)) !== i)) throw fail('Each person needs a different email address');
  const none = people.find(p => !NAMES.some(k => p[k]));
  if (none) throw fail(`Choose at least one kind of alert for ${none.email}`);
  const { rowCount } = await query('SELECT 1 FROM schools WHERE id::text = $1 AND is_active', [schoolId]);
  if (!rowCount) throw fail('School not found', 404);
  const on = key => people.map(p => p[key] === true);
  // One statement, so an alert never meets a half-saved list.
  await query(
    `WITH sent AS (SELECT * FROM unnest($2::text[], $3::bool[], $4::bool[], $5::bool[], $6::bool[], $7::bool[]) AS t(email, safety, ai_chats, filter_bypass, penalty_box, unblock_requests)),
     gone AS (DELETE FROM school_alert_people WHERE school_id = $1 AND lower(email) NOT IN (SELECT lower(email) FROM sent))
     INSERT INTO school_alert_people (school_id, email, safety, ai_chats, filter_bypass, penalty_box, unblock_requests)
     SELECT $1, email, safety, ai_chats, filter_bypass, penalty_box, unblock_requests FROM sent
     ON CONFLICT (school_id, lower(email)) DO UPDATE SET
       email = EXCLUDED.email, safety = EXCLUDED.safety, ai_chats = EXCLUDED.ai_chats, filter_bypass = EXCLUDED.filter_bypass,
       penalty_box = EXCLUDED.penalty_box, unblock_requests = EXCLUDED.unblock_requests`,
    [schoolId, emails, on('safety'), on('ai_chats'), on('filter_bypass'), on('penalty_box'), on('unblock_requests')]);
}

async function sendTest(schoolId) {
  const { rows } = await query(
    `SELECT p.email, s.name FROM school_alert_people p JOIN schools s ON s.id = p.school_id
     WHERE s.id::text = $1 AND s.is_active ORDER BY p.email`, [schoolId]);
  if (!rows.length) throw fail('Nobody is saved for this school yet');
  const to = rows.map(r => r.email);
  const result = await mailer.sendMail({
    to: to.join(','), subject: `[ClassHawk] Test safety alert for ${rows[0].name}`,
    text: `This is a test. ClassHawk will email you here about students of ${rows[0].name}.`,
  });
  if (!result.sent) throw fail(result.reason);
  return to;
}

module.exports = { schoolPeople, classPeople, coverage, deliver, sendWaiting, districtList, overview, setPeople, setDelay, sendTest, KINDS };
