const express  = require('express');
const { noFormula } = require('../services/spreadsheet');
const router   = express.Router();
const { pool } = require('../db');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const infoseciq = require('../services/infosecIq');
const { recordOutcome } = require('../services/rosterSync');
const { buildExitTicketPdf } = require('../services/exitTicket');

const auth = [authenticate, requirePermission('infoseciq')];

// ---------------------------------------------------------------------------
// Settings / credentials
// ---------------------------------------------------------------------------

router.get('/settings', ...auth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT key, value FROM settings
       WHERE key IN ('infoseciq_base_url','infoseciq_api_key','last_infoseciq_sync')`
    );
    const cfg = Object.fromEntries(rows.map(r => [r.key, r.value]));
    res.json({
      base_url:  cfg.infoseciq_base_url || '',
      api_key:   cfg.infoseciq_api_key  ? '***' : '',   // never return the real key
      has_key:   !!cfg.infoseciq_api_key,
      last_sync: cfg.last_infoseciq_sync || null,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/settings', ...auth, async (req, res) => {
  const { base_url, api_key, remove_key } = req.body;
  try {
    const pairs = [
      ['infoseciq_base_url', base_url || 'https://securityiq.infosecinstitute.com/api/v2'],
    ];
    if (remove_key) pairs.push(['infoseciq_api_key', '']);
    else if (api_key && api_key !== '***') pairs.push(['infoseciq_api_key', api_key]);
    for (const [key, value] of pairs) {
      await pool.query(
        `INSERT INTO settings (key, value, updated_at) VALUES ($1,$2,NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [key, value]
      );
    }
    res.json({ saved: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/test', ...auth, async (req, res) => {
  try {
    const result = await infoseciq.testConnection();
    res.json(result);
  } catch (err) { res.status(502).json({ error: err.message }); }
});

// ---------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------

router.post('/sync', ...auth, async (req, res) => {
  res.json({ status: 'started' });
  recordOutcome('infoseciq', () => infoseciq.syncAll().then(r => console.log('[infoseciq] sync complete:', JSON.stringify(r))));
});

router.post('/sync/learners', ...auth, async (req, res) => {
  res.json({ status: 'started' });
  infoseciq.syncLearners()
    .catch(err => console.error('[infoseciq] learner sync:', err.message));
});

router.post('/sync/campaigns', ...auth, async (req, res) => {
  res.json({ status: 'started' });
  infoseciq.syncCampaigns()
    .catch(err => console.error('[infoseciq] campaign sync:', err.message));
});

// ---------------------------------------------------------------------------
// Grade cards — per-learner security score cards
// ---------------------------------------------------------------------------

router.get('/grade-cards', ...auth, async (req, res) => {
  const { q, dept, grade, sort = 'last_name', order = 'asc', limit = 200, offset = 0 } = req.query;
  const allowed = ['last_name','first_name','letter_grade','grade_score','training_completion_pct',
                   'phished_count','modules_completed','training_time_minutes','last_activity_at'];
  const col = allowed.includes(sort) ? sort : 'last_name';
  const dir = order === 'desc' ? 'DESC' : 'ASC';

  try {
    const conditions = [];
    const params     = [];

    if (q) {
      params.push(`%${q}%`);
      conditions.push(`(first_name ILIKE $${params.length} OR last_name ILIKE $${params.length} OR email ILIKE $${params.length})`);
    }
    if (dept) {
      params.push(dept);
      conditions.push(`department = $${params.length}`);
    }
    if (grade) {
      params.push(grade.toUpperCase());
      conditions.push(`letter_grade = $${params.length}`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    params.push(parseInt(limit) || 200);
    params.push(parseInt(offset) || 0);

    const { rows } = await pool.query(
      `SELECT id, email, first_name, last_name, department,
              letter_grade, grade_score, phished_count, data_entry_count,
              training_time_minutes, modules_enrolled, modules_completed,
              assessments_passed, assessments_failed,
              training_completion_pct, last_activity_at, last_synced_at
       FROM infoseciq_learners
       ${where}
       ORDER BY ${col} ${dir} NULLS LAST, last_name ASC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    const { rows: [cnt] } = await pool.query(
      `SELECT COUNT(*) AS total FROM infoseciq_learners ${where}`,
      params.slice(0, -2)
    );

    const { rows: depts } = await pool.query(
      `SELECT DISTINCT department FROM infoseciq_learners WHERE department IS NOT NULL ORDER BY department`
    );

    // Grade distribution for the filter bar
    const { rows: dist } = await pool.query(
      `SELECT letter_grade, COUNT(*) AS cnt FROM infoseciq_learners
       GROUP BY letter_grade ORDER BY letter_grade`
    );

    res.json({
      gradeCards:   rows,
      total:        parseInt(cnt.total),
      departments:  depts.map(d => d.department),
      distribution: dist,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// CSV export
router.get('/grade-cards/export.csv', ...auth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT last_name, first_name, email, department,
              letter_grade, grade_score, phished_count, data_entry_count,
              training_completion_pct, modules_enrolled, modules_completed,
              training_time_minutes, assessments_passed, assessments_failed,
              last_activity_at
       FROM infoseciq_learners
       ORDER BY last_name, first_name`
    );
    const header = [
      'Last Name','First Name','Email','Department',
      'Letter Grade','Grade Score','Times Phished','Data Entry Events',
      'Training Completion %','Modules Assigned','Modules Completed',
      'Training Time (min)','Assessments Passed','Assessments Failed',
      'Last Activity',
    ].join(',');
    const csv = [header, ...rows.map(r => [
      r.last_name, r.first_name, r.email, r.department,
      r.letter_grade, r.grade_score, r.phished_count, r.data_entry_count,
      r.training_completion_pct, r.modules_enrolled, r.modules_completed,
      r.training_time_minutes, r.assessments_passed, r.assessments_failed,
      r.last_activity_at ? new Date(r.last_activity_at).toLocaleDateString() : '',
    ].map(v => `"${noFormula(v).replace(/"/g, '""')}"`).join(','))].join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="security-grade-cards.csv"');
    res.send(csv);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ---------------------------------------------------------------------------
// Dashboard summary
// ---------------------------------------------------------------------------

router.get('/summary', ...auth, async (req, res) => {
  try {
    const { rows: [stats] } = await pool.query(`
      SELECT
        COUNT(*)                                                          AS total_learners,
        ROUND(AVG(training_completion_pct), 1)                           AS avg_completion_pct,
        ROUND(AVG(risk_score), 1)                                        AS avg_risk_score,
        COUNT(*) FILTER (WHERE training_completion_pct >= 100)           AS fully_trained,
        COUNT(*) FILTER (WHERE training_completion_pct < 100)            AS incomplete,
        COUNT(*) FILTER (WHERE risk_score > 70)                          AS high_risk_count,
        ROUND(AVG(phishing_susceptibility), 1)                           AS avg_susceptibility
      FROM infoseciq_learners
    `);

    const { rows: [campStats] } = await pool.query(`
      SELECT
        COUNT(*)                                                          AS total_campaigns,
        COUNT(*) FILTER (WHERE status ILIKE 'active' OR status ILIKE 'running') AS active_campaigns,
        ROUND(AVG(click_rate), 1)                                         AS avg_click_rate,
        ROUND(AVG(report_rate), 1)                                        AS avg_report_rate,
        SUM(clicks)                                                       AS total_clicks,
        SUM(reports)                                                      AS total_reports,
        SUM(emails_sent)                                                  AS total_sent
      FROM infoseciq_campaigns
    `);

    const { rows: recentCampaigns } = await pool.query(`
      SELECT id, name, status, start_date, end_date, click_rate, report_rate,
             recipients_total, emails_sent, opens, clicks, reports
      FROM infoseciq_campaigns
      ORDER BY COALESCE(end_date, start_date) DESC
      LIMIT 5
    `);

    const { rows: highRisk } = await pool.query(`
      SELECT id, email, first_name, last_name, department, risk_score
      FROM infoseciq_learners
      WHERE risk_score > 70
      ORDER BY risk_score DESC, last_name
      LIMIT 10
    `);

    const { rows: [syncInfo] } = await pool.query(
      `SELECT value FROM settings WHERE key = 'last_infoseciq_sync'`
    );

    res.json({
      learners:        stats,
      campaigns:       campStats,
      recentCampaigns,
      highRisk,
      lastSync:        syncInfo?.value || null,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ---------------------------------------------------------------------------
// Learners
// ---------------------------------------------------------------------------

router.get('/learners', ...auth, async (req, res) => {
  const { q, dept, sort = 'risk_score', order = 'desc', limit = 100, offset = 0 } = req.query;
  const allowed = ['risk_score','training_completion_pct','last_name','phishing_susceptibility','department','last_activity_at'];
  const col = allowed.includes(sort) ? sort : 'risk_score';
  const dir = order === 'asc' ? 'ASC' : 'DESC';
  try {
    const conditions = [];
    const params = [];
    if (q) {
      params.push(`%${q}%`);
      conditions.push(`(first_name ILIKE $${params.length} OR last_name ILIKE $${params.length} OR email ILIKE $${params.length})`);
    }
    if (dept) {
      params.push(dept);
      conditions.push(`department = $${params.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    params.push(parseInt(limit) || 100);
    params.push(parseInt(offset) || 0);
    const { rows } = await pool.query(
      `SELECT id, email, first_name, last_name, department,
              risk_score, training_completion_pct, courses_assigned, courses_completed,
              phishing_susceptibility, last_activity_at, last_synced_at
       FROM infoseciq_learners
       ${where}
       ORDER BY ${col} ${dir} NULLS LAST
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    const { rows: [cnt] } = await pool.query(
      `SELECT COUNT(*) AS total FROM infoseciq_learners ${where}`,
      params.slice(0, -2)
    );

    const { rows: depts } = await pool.query(
      `SELECT DISTINCT department FROM infoseciq_learners WHERE department IS NOT NULL ORDER BY department`
    );

    res.json({ learners: rows, total: parseInt(cnt.total), departments: depts.map(d => d.department) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /infoseciq/learners/by-email/:email — for user detail page cross-reference
router.get('/learners/by-email/:email', ...auth, async (req, res) => {
  try {
    const { rows: [learner] } = await pool.query(
      `SELECT * FROM infoseciq_learners WHERE email ILIKE $1 LIMIT 1`,
      [req.params.email]
    );
    if (!learner) return res.status(404).json({ error: 'Not found' });

    // Also fetch their phishing results
    const { rows: results } = await pool.query(`
      SELECT icr.*, ic.name AS campaign_name, ic.start_date, ic.end_date
      FROM infoseciq_campaign_results icr
      JOIN infoseciq_campaigns ic ON ic.id = icr.campaign_id
      WHERE icr.email ILIKE $1
      ORDER BY icr.sent_at DESC
      LIMIT 10
    `, [req.params.email]);

    res.json({ ...learner, phishing_history: results });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

router.get('/campaigns', ...auth, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT id, name, status, start_date, end_date, recipients_total, emails_sent,
             opens, clicks, reports, click_rate, report_rate, last_synced_at
      FROM infoseciq_campaigns
      ORDER BY COALESCE(end_date, start_date) DESC NULLS LAST
    `);
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/campaigns/:id', ...auth, async (req, res) => {
  try {
    const { rows: [campaign] } = await pool.query(
      `SELECT * FROM infoseciq_campaigns WHERE id = $1`, [req.params.id]
    );
    if (!campaign) return res.status(404).json({ error: 'Not found' });

    const { rows: results } = await pool.query(`
      SELECT email, first_name, last_name, department,
             sent_at, opened_at, clicked_at, reported_at
      FROM infoseciq_campaign_results
      WHERE campaign_id = $1
      ORDER BY last_name, first_name
    `, [req.params.id]);

    const clickers  = results.filter(r => r.clicked_at);
    const reporters = results.filter(r => r.reported_at);

    res.json({ ...campaign, results, clickers, reporters });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ---------------------------------------------------------------------------
// Exit Ticket PDF
// GET  /infoseciq/exit-ticket/:email   — single staff member
// GET  /infoseciq/exit-ticket/bulk     — all Infosec IQ learners (alphabetical)
// ---------------------------------------------------------------------------

async function buildTicketData(email, requiredCourses) {
  // Infosec IQ learner record
  const { rows: [learner] } = await pool.query(
    `SELECT * FROM infoseciq_learners WHERE LOWER(email) = LOWER($1) LIMIT 1`, [email]
  );

  // Devices from Snipe-IT
  const { rows: devices } = await pool.query(
    `SELECT device_name, asset_tag, device_model
     FROM integration_devices
     WHERE source = 'snipeit' AND LOWER(assigned_email) = LOWER($1)
     ORDER BY device_name`, [email]
  );

  // Open Zammad tickets for this person
  const { rows: tickets } = await pool.query(
    `SELECT number, title, state, priority, created_at, group_name
     FROM zammad_tickets
     WHERE LOWER(customer_email) = LOWER($1)
       AND state NOT IN ('closed', 'merged', 'removed')
     ORDER BY created_at DESC
     LIMIT 50`, [email]
  );

  // Look up their name from ClassGuard users table first, fallback to learner record
  const { rows: [cgUser] } = await pool.query(
    `SELECT full_name FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`, [email]
  );
  const staffName = cgUser?.full_name
    || (learner ? `${learner.first_name || ''} ${learner.last_name || ''}`.trim() : email);

  return { staffName, email, learner: learner || null, devices, tickets };
}

router.get('/exit-ticket/bulk', ...auth, async (req, res) => {
  try {
    const { rows: setting } = await pool.query(
      `SELECT value FROM settings WHERE key = 'infoseciq_required_courses' LIMIT 1`
    );
    const required = parseInt(setting[0]?.value || '10') || 10;

    const { rows: learners } = await pool.query(
      `SELECT email FROM infoseciq_learners WHERE email IS NOT NULL ORDER BY last_name, first_name`
    );
    if (learners.length === 0) return res.status(404).json({ error: 'No learners found. Run a sync first.' });

    const staffList = await Promise.all(
      learners.map(l => buildTicketData(l.email, required))
    );

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="exit-tickets-${new Date().toISOString().slice(0,10)}.pdf"`);
    const doc = buildExitTicketPdf(staffList, required);
    doc.pipe(res);
  } catch (err) {
    console.error('[infoseciq] exit-ticket/bulk error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

router.get('/exit-ticket/:email', ...auth, async (req, res) => {
  try {
    const { rows: setting } = await pool.query(
      `SELECT value FROM settings WHERE key = 'infoseciq_required_courses' LIMIT 1`
    );
    const required = parseInt(setting[0]?.value || '10') || 10;

    const data = await buildTicketData(req.params.email, required);
    const safeName = (data.staffName || data.email).replace(/[^a-z0-9]/gi, '-');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="exit-ticket-${safeName}.pdf"`);
    const doc = buildExitTicketPdf([data], required);
    doc.pipe(res);
  } catch (err) {
    console.error('[infoseciq] exit-ticket error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
