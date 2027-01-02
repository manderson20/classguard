// What a student typed or searched for that may mean they are at risk. Chrome
// sends only a passage that met one of the rules (concernRules.js). It is checked
// again here, so a device can't decide how serious something is.
//
// An alert is a row in `screenshots`, like every other safety alert, so that the
// same page, people, limits and retention apply. It exists before its picture
// does, and without one if there can't be any. Each match is in safety_matches.
//
// Off until the setting below is on. Students only.
const { query, withTransaction } = require('../db');
const events = require('../events');
const { seal, open } = require('./secretBox');
const { RULES, check, byId, higher, forChrome, LEVELS, normalize } = require('./concernRules');
const alertHistory = require('./alertHistory');

const ON_KEY = 'concern_check';
const KEYS = { [ON_KEY]: 'on', concern_rules_off: 'off', concern_message_on: 'message_on', concern_message: 'message' };
const MESSAGE = 'You matter, and you don’t have to handle this alone. Call or text 988 at any time to talk with someone. It’s free. You can also talk to a counselor, a teacher or another adult you trust. If you are in danger now, call 911.';
const MESSAGE_MAX = 500;
const SOURCES = { search: 'Search', typed: 'Typed on a website', page: 'Words on a page' };
const SCORES = { urgent: 95, review: 70, background: 45 };
const PAGE_RULE = 'page';

const MAX_TEXT = 1000;
const JOIN_HOURS = 24;       // a match joins an alert with activity in this time
const SAME_MINUTES = 10;     // the same words again are only counted
const RENOTIFY_MINUTES = 30;
const FOLLOW_UP_MINUTES = 30; // then concernFollowUp.js
const SEVERAL = 3;           // this many different "review" matches in a day are urgent
const MAX_MATCHES = 200;     // kept for one alert

class BadConcern extends Error {}

// Asked on every heartbeat from every device, so remembered for a few seconds.
let known = null;
async function settings() {
  if (!known || known.until < Date.now()) {
    const { rows } = await query('SELECT key, value FROM settings WHERE key = ANY($1)', [Object.keys(KEYS)]);
    const saved = Object.fromEntries(rows.map(r => [KEYS[r.key], r.value]));
    known = {
      on: saved.on === 'true', off: (saved.off || '').split(',').filter(id => byId.has(id)),
      message_on: saved.message_on === 'true', message: saved.message || MESSAGE, until: Date.now() + 15_000,
    };
  }
  return known;
}
const isOn = async () => (await settings()).on;

// changes: some of on, off (a list of rules), message_on and message.
async function save(changes) {
  for (const [key, name] of Object.entries(KEYS)) {
    if (changes[name] === undefined) continue;
    await query(`INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
                 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [key, String(changes[name])]);
  }
  forget();
}

// The rules for Chrome, without those the school turned off.
async function rules() {
  const { off } = await settings();
  return off.length ? { version: `${forChrome.version}-${off.join('.')}`, rules: forChrome.rules.filter(r => !off.includes(r.id)) } : forChrome;
}
const forget = () => { known = null; };
const appliesTo = async (user) => user?.role === 'student' && isOn();

const tidy = (value, max) => (typeof value === 'string' ? value.replaceAll('\u0000', '').trim().slice(0, max) : '');

async function read(body) {
  const { source } = body || {};
  if (!Object.hasOwn(SOURCES, source)) throw new BadConcern('Unknown source');
  const text = tidy(body.text, MAX_TEXT);
  const url = tidy(body.url, 2000);
  if (!text || !url) throw new BadConcern('text and url required');
  const match = { source, text, url, title: tidy(body.title, 500) || null };
  if (source !== 'page') {
    const found = check(text, source, (await settings()).off);
    return found && { ...match, rule: found.id, level: found.level };
  }
  // Words on a page: one of the school's own keywords. Reading isn't a sign by itself.
  const { rowCount } = await query(
    `SELECT 1 FROM content_keywords WHERE is_active AND category = 'self_harm' AND lower(keyword) = lower($1)`, [text]);
  return rowCount ? { ...match, rule: PAGE_RULE, level: 'background' } : null;
}

// Returns { id, level, picture }, or null when nothing matched. picture: Chrome
// should add one (POST /extension/screenshot with alert_id).
async function record(studentId, body) {
  const match = await read(body);
  if (!match) return null;

  const result = await withTransaction(async (client) => {
    // One at a time per student: a search and the typing before it arrive together.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`concern:${studentId}`]);
    const background = match.level === 'background';
    const { rows: [alert] } = await client.query(
      `SELECT * FROM screenshots
       WHERE student_id = $1 AND trigger = 'concern' AND status = ANY($2)
         AND COALESCE(last_repeat_at, created_at) > NOW() - INTERVAL '${JOIN_HOURS} hours'
       ORDER BY created_at DESC LIMIT 1`,
      [studentId, background ? ['background'] : ['new', 'in_review']]);

    // The same again a moment later, such as typing it and then searching for it.
    if (alert) {
      const { rows: recent } = await client.query(
        `SELECT id, excerpt FROM safety_matches WHERE screenshot_id = $1 AND rule = $2 AND last_at > NOW() - INTERVAL '${SAME_MINUTES} minutes'`,
        [alert.id, match.rule]);
      const words = normalize(match.text).toLowerCase();
      const same = recent.find(r => {
        const before = normalize(open(r.excerpt)).toLowerCase();
        return before && (before.includes(words) || words.includes(before));
      });
      if (same) {
        await client.query('UPDATE safety_matches SET repeats = repeats + 1, last_at = NOW(), excerpt = CASE WHEN $2 THEN $3 ELSE excerpt END WHERE id = $1',
          [same.id, words.length > normalize(open(same.excerpt)).length, seal(match.text)]);
        await client.query('UPDATE screenshots SET last_repeat_at = NOW() WHERE id = $1', [alert.id]);
        return { id: alert.id, level: match.level, picture: false };
      }
    }

    let { level } = match;
    if (level === 'review' && alert) {
      const { rows: [{ n }] } = await client.query(
        `SELECT COUNT(*)::int AS n FROM safety_matches WHERE screenshot_id = $1 AND level = 'review' AND created_at > NOW() - INTERVAL '24 hours'`, [alert.id]);
      if (n + 1 >= SEVERAL) level = 'urgent';
    }

    const was = alert && (alert.risk_score >= SCORES.urgent ? 'urgent' : alert.risk_score >= SCORES.review ? 'review' : 'background');
    const raised = alert && higher(level, was);
    const label = byId.get(match.rule)?.label || 'Words on a page';
    let id = alert?.id;
    if (!alert) {
      ({ rows: [{ id }] } = await client.query(
        `INSERT INTO screenshots (student_id, url, page_title, trigger, trigger_detail, risk_score, risk_category, status)
         VALUES ($1, $2, $3, 'concern', $4, $5, 'self_harm', $6) RETURNING id`,
        [studentId, match.url, match.title, label, SCORES[level], background ? 'background' : 'new']));
    } else {
      await client.query(
        `UPDATE screenshots SET repeats = repeats + 1, last_repeat_at = NOW(),
           risk_score = GREATEST(risk_score, $2), trigger_detail = CASE WHEN $3 THEN $4 ELSE trigger_detail END WHERE id = $1`,
        [id, SCORES[level], !!raised, label]);
    }
    await client.query(
      `INSERT INTO safety_matches (screenshot_id, level, source, rule, url, page_title, excerpt)
       SELECT $1, $2, $3, $4, $5, $6, $7 WHERE $2 <> 'background' OR (SELECT COUNT(*) FROM safety_matches WHERE screenshot_id = $1) < ${MAX_MATCHES}`,
      [id, match.level, match.source, match.rule, match.url, match.title, seal(match.text)]);

    if (!alert) await alertHistory.add(id, 'matched', { level, rule: label, source: SOURCES[match.source], host: hostOf(match.url) }, null, client);
    else if (raised) await alertHistory.add(id, 'raised', { level, rule: label, source: SOURCES[match.source], host: hostOf(match.url) }, null, client);

    // Claimed in the database, so that a burst sends one email. Something urgent
    // that joins an alert later on is told again.
    let notify = false;
    if (level === 'urgent') {
      notify = (await client.query(
        `UPDATE screenshots SET alerted_at = NOW(), followup_at = COALESCE(followup_at, NOW() + INTERVAL '${FOLLOW_UP_MINUTES} minutes')
         WHERE id = $1 AND (alerted_at IS NULL OR alerted_at < NOW() - INTERVAL '${RENOTIFY_MINUTES} minutes')`, [id])).rowCount > 0;
      if (!alert?.alerted_at) await alertHistory.add(id, 'urgent', {}, null, client);
    }
    return { id, level, message: background ? null : await messageFor(studentId, id, client), picture: !background && !alert?.file_path, notify, again: notify && !!alert?.alerted_at };
  });

  if (result.notify) tell(studentId, { ...result, ...match }).catch(err => console.error('[concerns] telling staff failed:', err.message));
  return { id: result.id, level: result.level, picture: result.picture, message: result.message || null };
}

// What the student sees, at most once a day, if the school wants that.
async function messageFor(studentId, alertId, client) {
  const { message_on, message } = await settings();
  if (!message_on) return null;
  const { rowCount } = await client.query(
    `SELECT 1 FROM safety_alert_events e JOIN screenshots s ON s.id = e.screenshot_id
     WHERE s.student_id = $1 AND e.kind = 'message' AND e.created_at > NOW() - INTERVAL '24 hours' LIMIT 1`, [studentId]);
  if (rowCount) return null;
  await alertHistory.add(alertId, 'message', {}, null, client);
  return message;
}

// Who, where and how serious, but never what was typed.
async function tell(studentId, { id, source, url, again }) {
  events.emit('safety:urgent_alert', {
    screenshotId: id, studentId, waiting: true, category: 'self_harm', riskScore: SCORES.urgent, created_at: new Date().toISOString(),
  });
  const { rows: [student] } = await query('SELECT full_name, email FROM users WHERE id = $1', [studentId]);
  const mail = { alertId: id, studentId, studentName: student?.full_name || student?.email, source: SOURCES[source], host: hostOf(url), again };
  const sent = require('./mailer').sendConcernAlert(mail);
  require('./zammad').createTicketForEvent('safety_alert', {
    title: `Safety Alert — self-harm — ${mail.studentName || 'Unknown student'}`,
    body: `ClassHawk flagged something this student typed or searched for as a possible sign of self-harm.\n\nStudent: ${mail.studentName || 'Unknown student'}\nAlert ID: ${id}\n\nOpen Screenshots in ClassHawk to read it.`,
    customerEmail: student?.email || '',
  }).catch(err => console.error('[zammad/concern]', err.message));
  await sent;
}
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return null; } };

// For the window of one alert: its matches, and what else this student searched
// for or read about the subject in the week before.
async function matchesOf(alert) {
  const { rows } = await query(
    `SELECT m.*, (m.screenshot_id <> $1) AS other FROM safety_matches m JOIN screenshots s ON s.id = m.screenshot_id
     WHERE m.screenshot_id = $1
        OR (s.student_id = $2 AND s.status = 'background' AND m.created_at > $3::timestamptz - INTERVAL '7 days')
     ORDER BY (m.screenshot_id = $1) DESC, m.created_at DESC LIMIT 300`, [alert.id, alert.student_id, alert.created_at]);
  return rows.map(m => ({
    id: m.id, level: m.level, source: SOURCES[m.source] || m.source, rule: byId.get(m.rule)?.label || 'Words on a page',
    url: m.url, page_title: m.page_title, text: open(m.excerpt), repeats: m.repeats, created_at: m.created_at, last_at: m.last_at, other: m.other,
  }));
}

// For the settings page: each rule, how many alerts it was part of in 90 days, and
// how many of the decided ones turned out to be nothing.
async function ruleUse() {
  const [{ off }, { rows }] = await Promise.all([settings(), query(
    `SELECT m.rule, COUNT(DISTINCT s.id)::int AS alerts, COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'dismissed')::int AS wrong,
            COUNT(DISTINCT s.id) FILTER (WHERE s.status IN ('dismissed', 'resolved'))::int AS decided
     FROM safety_matches m JOIN screenshots s ON s.id = m.screenshot_id
     WHERE m.created_at > NOW() - INTERVAL '90 days' GROUP BY m.rule`)]);
  return RULES.map(({ id, label, level }) => {
    const { alerts = 0, wrong = 0, decided = 0 } = rows.find(r => r.rule === id) || {};
    return { id, label, level, on: !off.includes(id), alerts, wrong, decided };
  });
}

module.exports = {
  ON_KEY, SOURCES, SCORES, LEVELS, MESSAGE, MESSAGE_MAX, BadConcern, isOn, settings, save, appliesTo, forget, record, matchesOf, rules, ruleUse, hostOf,
};
