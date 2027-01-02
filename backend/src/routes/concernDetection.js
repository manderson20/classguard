// The settings of self-harm detection (services/concerns.js). The alerts
// themselves are under /extension/screenshots.
const { Router } = require('express');
const { query } = require('../db');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const concerns = require('../services/concerns');
const notice = require('../services/concernNotice');
const recipients = require('../services/safetyRecipients');
const { getSmtpSettings } = require('../services/mailer');
const { byId } = require('../services/concernRules');

const router = Router();
const ACTION = 'concern_detection';

async function overview() {
  const [{ on, message_on, message }, rules, accepted, smtp, district, schools, { rows: changes }] = await Promise.all([
    concerns.settings(), concerns.ruleUse(), notice.last(), getSmtpSettings(), recipients.districtList(), recipients.coverage('safety'),
    query(`SELECT a.created_at, a.details, u.full_name, u.email FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
           WHERE a.action = $1 ORDER BY a.created_at DESC LIMIT 10`, [ACTION]),
  ]);
  return {
    on, message_on, message, message_max: concerns.MESSAGE_MAX, default_message: concerns.MESSAGE, rules,
    notice: { title: notice.TITLE, paragraphs: notice.PARAGRAPHS, confirm: notice.CONFIRM, version: notice.VERSION, accepted },
    ready: { mail: !!smtp.smtp_host, district: district.length, ...schools },
    history: changes.map(c => ({ at: c.created_at, by: c.full_name || c.email || 'Unknown', changes: c.details })),
  };
}

router.get('/', authenticate, requirePermission('concern_detection.view'), async (req, res) => res.json(await overview()));

// Only what is sent is changed: on, message_on, message, rule: { id, on }.
// accept_version: the notice that was on the screen, read and accepted.
router.put('/', authenticate, requirePermission('concern_detection.edit'), async (req, res) => {
  const { on, message_on, message, rule, accept_version } = req.body || {};
  const bad = (error, status = 400) => res.status(status).json({ error });
  for (const [name, value] of Object.entries({ on, message_on })) {
    if (value !== undefined && typeof value !== 'boolean') return bad(`${name} must be true or false`);
  }
  const now = await concerns.settings();
  const changes = {};
  const details = {};

  if (message !== undefined) {
    const text = typeof message === 'string' ? message.trim() : '';
    if (!text || text.length > concerns.MESSAGE_MAX) return bad(`The message must have 1 to ${concerns.MESSAGE_MAX} characters`);
    if (text !== now.message) { changes.message = text; details.message = text; }
  }
  if (rule !== undefined) {
    if (!byId.has(rule?.id) || typeof rule.on !== 'boolean') return bad('Unknown rule');
    if (now.off.includes(rule.id) === rule.on) {
      changes.off = rule.on ? now.off.filter(id => id !== rule.id) : [...now.off, rule.id].sort();
      details.rule = { label: byId.get(rule.id).label, on: rule.on };
    }
  }
  if (message_on !== undefined && message_on !== now.message_on) changes.message_on = details.message_on = message_on;

  if (accept_version !== undefined) {
    if (accept_version !== notice.VERSION) return bad('The notice has changed. Reload the page and read it again.', 409);
    await notice.accept(req.user.userId);
    details.accepted = notice.VERSION;
  }
  if (on !== undefined && on !== now.on) {
    if (on && !(await notice.last())?.current) return bad('Accept the notice first');
    changes.on = details.on = on;
  }

  if (Object.keys(changes).length) await concerns.save(changes);
  if (Object.keys(details).length) {
    await query(`INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, $2, 'settings', $3)`,
      [req.user.userId, ACTION, JSON.stringify(details)]);
  }
  res.json(await overview());
});

module.exports = router;
