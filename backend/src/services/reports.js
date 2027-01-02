// Generic reports framework -- a registry of report types, each producing
// a PDF snapshot + a JSON summary (for the history list). Adding a new
// report type means adding one entry here; routes/reports.js and the
// frontend's picker are both driven off this registry, not hardcoded
// per-type routes.
const PDFDocument = require('pdfkit');
const { query } = require('../db');
const config = require('../config');
const { buildSessionReport } = require('./classpulse');
const { peopleIn } = require('./places');
const { getTimeZone, formatDate, formatTime, formatDateTime } = require('./schoolTime');

function renderHeader(doc, title, subtitle) {
  doc.fontSize(18).font('Helvetica-Bold').text('ClassGuard');
  doc.fontSize(14).font('Helvetica').text(title);
  if (subtitle) doc.fontSize(10).fillColor('#666').text(subtitle).fillColor('#000');
  doc.fontSize(9).fillColor('#888').text(`Generated ${formatDateTime(new Date())}`).fillColor('#000');
  doc.moveDown(1);
}

function renderTable(doc, headers, rows, colWidths) {
  const startX = doc.x;
  doc.font('Helvetica-Bold').fontSize(9);
  let x = startX;
  const top = doc.y;
  headers.forEach((h, i) => { doc.text(h, x, top, { width: colWidths[i] }); x += colWidths[i]; });
  doc.moveDown(0.3);
  doc.font('Helvetica').fontSize(9);
  for (const row of rows) {
    const y = doc.y;
    x = startX;
    row.forEach((cell, i) => { doc.text(String(cell), x, y, { width: colWidths[i] }); x += colWidths[i]; });
    doc.moveDown(0.1);
    if (doc.y > 720) doc.addPage();
  }
  doc.x = startX; // what follows starts at the margin again
}

function pdfToBuffer(doc) {
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  doc.end();
  return done;
}

function countIPv4(cidr) {
  const [, prefix] = cidr.split('/');
  const bits = 32 - parseInt(prefix, 10);
  if (bits <= 0) return 1;
  return Math.pow(2, bits) - 2; // exclude network + broadcast
}

// ---------------------------------------------------------------------------
// IPAM Subnet Utilization
// ---------------------------------------------------------------------------
async function generateIpamUtilization() {
  const { rows: subnets } = await query(
    `SELECT s.id, s.subnet, s.ip_version, s.name, s.alert_threshold_pct,
            COUNT(ia.id)::int AS documented_ips
     FROM ipam_subnets s
     LEFT JOIN ip_addresses ia ON ia.ipam_subnet_id = s.id
     GROUP BY s.id
     ORDER BY s.subnet`
  );

  const rowsForTable = [];
  let overThreshold = 0;
  for (const s of subnets) {
    if (s.ip_version === 4) {
      const total = countIPv4(s.subnet);
      const pct = total > 0 ? Math.round((s.documented_ips / total) * 1000) / 10 : 0;
      if (pct >= (s.alert_threshold_pct || 90)) overThreshold++;
      rowsForTable.push([s.subnet, s.name || '—', s.documented_ips, total, `${pct}%`]);
    } else {
      // IPv6 address space is too large for a meaningful "% full" figure —
      // documented-count is the only sane thing to report.
      rowsForTable.push([s.subnet, s.name || '—', s.documented_ips, '—', 'n/a (IPv6)']);
    }
  }

  const doc = new PDFDocument({ margin: 50 });
  renderHeader(doc, 'Subnet Utilization Report');
  doc.fontSize(11).font('Helvetica-Bold').text(`${subnets.length} subnets, ${overThreshold} at/over their alert threshold`);
  doc.moveDown(1);
  renderTable(doc, ['Subnet', 'Name', 'Documented', 'Total', 'Utilization'], rowsForTable, [140, 140, 80, 70, 90]);

  const pdfBuffer = await pdfToBuffer(doc);
  return {
    summary: { total_subnets: subnets.length, over_threshold: overThreshold },
    pdfBuffer,
  };
}

// ---------------------------------------------------------------------------
// DNS Filtering / Compliance. Auditors want to see that the filter was
// installed and working in the period, so it also says on how many days it was
// used, which lists were on, and how much only Passive Mode let through.
// ---------------------------------------------------------------------------
const REASONS = {
  deny_list: 'Blocked site in a policy', default_deny: 'Not on the allow list', blocklist: 'Blocklist',
  lesson_mode: 'Not part of the lesson', penalty_box: 'Penalty Box', lockdown: 'Lockdown test', private_relay: 'iCloud Private Relay',
};
const reasonText = r => (r.startsWith('category:') ? `Category: ${r.slice(9).replace(/_/g, ' ')}` : REASONS[r] || r);

async function generateDnsFiltering({ from, to, places }) {
  // For a role limited to some places: only what the people there did, and nothing
  // about the setup of the whole filter.
  const values = [from, to];
  const theirs = places ? `user_id IN ${peopleIn(places, values)}` : 'true';
  const zone = await getTimeZone();
  const [{ rows: perDay }, { rows: topDomains }, { rows: topReasons }, { rows: cacheRow }, { rows: pageSites }, { rows: lists }, { rows: categories }] = await Promise.all([
    query(`SELECT action, (queried_at AT TIME ZONE $${values.length + 1})::date::text AS day, COUNT(*)::int AS count, COUNT(*) FILTER (WHERE dry_run)::int AS passive
           FROM dns_logs WHERE queried_at >= $1 AND queried_at < $2 AND ${theirs} GROUP BY 1, 2`, [...values, zone]),
    query(
      `SELECT domain, COUNT(*)::int AS count FROM dns_logs
       WHERE action = 'blocked' AND queried_at >= $1 AND queried_at < $2 AND ${theirs}
       GROUP BY domain ORDER BY count DESC LIMIT 15`,
      values
    ),
    query(
      `SELECT COALESCE(block_reason, 'unspecified') AS reason, COUNT(*)::int AS count FROM dns_logs
       WHERE action = 'blocked' AND queried_at >= $1 AND queried_at < $2 AND ${theirs}
       GROUP BY reason ORDER BY count DESC`,
      values
    ),
    query(
      `SELECT COUNT(*) FILTER (WHERE cache_hit = true)::int AS hits, COUNT(*) FILTER (WHERE cache_hit = false)::int AS misses
       FROM dns_logs WHERE queried_at >= $1 AND queried_at < $2 AND ${theirs}`,
      values
    ),
    // Chrome stops these before there is a lookup, also away from school.
    query(
      `SELECT lower(substring(url from '^https?://(?:www\\.)?([^/:?#]+)')) AS site, COUNT(*)::int AS count,
              SUM(COUNT(*)) OVER ()::int AS total
       FROM browser_history WHERE action = 'blocked' AND visited_at >= $1 AND visited_at < $2 AND ${theirs}
       GROUP BY site ORDER BY count DESC LIMIT 15`,
      values
    ),
    query(`SELECT name, domain_count, last_synced_at FROM blocklist_sources WHERE is_active ORDER BY name`),
    query(`SELECT name FROM website_categories WHERE is_blocked_default ORDER BY sort_order, name`),
  ]);
  const pagesBlocked = pageSites[0]?.total || 0;

  const sum = (rows, field = 'count') => rows.reduce((s, r) => s + r[field], 0);
  const totalQueries = sum(perDay);
  const blocked = sum(perDay.filter(r => r.action === 'blocked'));
  const passive = sum(perDay, 'passive');
  const activeDays = new Set(perDay.map(r => r.day)).size;
  // Round: a month with a clock change is an hour longer or shorter.
  const days = Math.max(1, Math.round((Math.min(to, Date.now()) - from) / 86400_000));
  const blockRate = totalQueries > 0 ? Math.round((blocked / totalQueries) * 1000) / 10 : 0;
  const { hits = 0, misses = 0 } = cacheRow[0] || {};
  const cacheHitRate = (hits + misses) > 0 ? Math.round((hits / (hits + misses)) * 1000) / 10 : null;

  const doc = new PDFDocument({ margin: 50 });
  renderHeader(doc, 'DNS Filtering Report', `${formatDate(from)} – ${formatDate(to - 1)}`);

  if (places) {
    doc.fontSize(11).font('Helvetica-Bold').text(`Covers: ${places.names.join(', ')}`);
    doc.fontSize(10).font('Helvetica').text('Only people there who were signed in are counted.');
    doc.moveDown(0.5);
  }
  doc.fontSize(10).font('Helvetica').text(
    `ClassGuard ${config.version} filters the internet for this school. It checks every website lookup on the school network, ` +
    'and the pages students open in Chrome, against the school\'s policies, blocked categories and blocklists.');
  doc.moveDown(0.5);
  doc.fontSize(11).font('Helvetica-Bold').text(`Days with filter activity: ${activeDays} of ${days}`);
  if (passive) {
    doc.font('Helvetica').text(
      `Passive Mode was on for some or all of this period. ${passive.toLocaleString()} lookups would have been blocked but were let through. ` +
      'Use the reports of the filter that was blocking at that time as well.');
  }
  doc.fontSize(11).font('Helvetica-Bold').text(`Total queries: ${totalQueries.toLocaleString()}`);
  doc.font('Helvetica').text(`Blocked: ${blocked.toLocaleString()} (${blockRate}%)`);
  if (cacheHitRate != null && !places) doc.text(`Cache hit rate: ${cacheHitRate}%`);
  doc.moveDown(1);

  doc.fontSize(13).font('Helvetica-Bold').text('Block Reasons');
  doc.moveDown(0.3);
  if (!topReasons.length) {
    doc.fontSize(10).font('Helvetica').fillColor('#666').text('No blocked queries in this period.').fillColor('#000');
  } else {
    renderTable(doc, ['Reason', 'Count'], topReasons.map(r => [reasonText(r.reason), r.count]), [300, 100]);
  }
  doc.moveDown(1);

  doc.fontSize(13).font('Helvetica-Bold').text('Top Blocked Domains');
  doc.moveDown(0.3);
  if (!topDomains.length) {
    doc.fontSize(10).font('Helvetica').fillColor('#666').text('No blocked domains in this period.').fillColor('#000');
  } else {
    renderTable(doc, ['Domain', 'Count'], topDomains.map(d => [d.domain, d.count]), [350, 100]);
  }
  doc.moveDown(1);

  doc.fontSize(13).font('Helvetica-Bold').text('Pages Blocked in Students\' Chrome');
  doc.moveDown(0.3);
  doc.fontSize(10).font('Helvetica').text(`${pagesBlocked.toLocaleString()} times, at school and away from it.`);
  if (pageSites.length) renderTable(doc, ['Site', 'Count'], pageSites.map(s => [s.site || 'unknown', s.count]), [350, 100]);

  if (!places) {
    doc.moveDown(1);

    doc.fontSize(13).font('Helvetica-Bold').text('Filter Setup When This Report Was Made');
    doc.moveDown(0.3);
    doc.fontSize(10).font('Helvetica').text(`Categories blocked by default: ${categories.map(c => c.name).join(', ') || 'none'}.`);
    doc.moveDown(0.5);
    if (lists.length) {
      renderTable(doc, ['Blocklist', 'Sites', 'Last Updated'],
        lists.map(l => [l.name, (l.domain_count || 0).toLocaleString(), l.last_synced_at ? formatDate(l.last_synced_at) : 'never']), [270, 80, 100]);
    }
  }

  const pdfBuffer = await pdfToBuffer(doc);
  return {
    summary: { days, active_days: activeDays, passive, total_queries: totalQueries, blocked, pages_blocked_in_chrome: pagesBlocked, block_rate_pct: blockRate, cache_hit_rate_pct: places ? null : cacheHitRate },
    pdfBuffer,
  };
}

// ---------------------------------------------------------------------------
// Infosec IQ Cybersecurity Awareness
// ---------------------------------------------------------------------------
async function generateInfosecIqAwareness() {
  const [
    { rows: totals },
    { rows: gradeRows },
    { rows: campaigns },
    { rows: highRisk },
    { rows: syncRow },
  ] = await Promise.all([
    query(`
      SELECT
        COUNT(*)::int                                           AS total_learners,
        ROUND(AVG(training_completion_pct), 1)                 AS avg_completion_pct,
        COUNT(*) FILTER (WHERE training_completion_pct = 100)::int AS fully_trained,
        ROUND(AVG(risk_score), 1)                              AS avg_risk_score,
        ROUND(AVG(phishing_susceptibility), 1)                 AS avg_phishing_susc
      FROM infoseciq_learners
    `),
    query(`
      SELECT
        letter_grade,
        COUNT(*)::int                           AS count,
        ROUND(AVG(training_completion_pct), 1) AS avg_completion_pct,
        ROUND(AVG(risk_score), 1)              AS avg_risk_score
      FROM infoseciq_learners
      WHERE letter_grade IS NOT NULL
      GROUP BY letter_grade
      ORDER BY letter_grade
    `),
    query(`
      SELECT name, campaign_type, status, recipients_total, emails_sent,
             clicks, reports, click_rate, report_rate, start_date, end_date
      FROM infoseciq_campaigns
      ORDER BY COALESCE(start_date, '1970-01-01') DESC
      LIMIT 50
    `),
    query(`
      SELECT first_name, last_name, email, letter_grade, risk_score,
             training_completion_pct, phishing_susceptibility
      FROM infoseciq_learners
      WHERE letter_grade IN ('D', 'D+', 'D-', 'F')
         OR risk_score >= 70
      ORDER BY risk_score DESC NULLS LAST, letter_grade
    `),
    query(`SELECT value FROM settings WHERE key = 'last_infoseciq_sync'`),
  ]);

  const t = totals[0] || {};
  const lastSync = syncRow[0]?.value
    ? formatDateTime(syncRow[0].value)
    : 'Never';

  const doc = new PDFDocument({ margin: 50 });
  renderHeader(
    doc,
    'Infosec IQ Cybersecurity Awareness Report',
    `Data as of last sync: ${lastSync}`
  );

  if (!t.total_learners) {
    doc.fontSize(11).font('Helvetica').fillColor('#666').text('No learner data synced yet. Run a sync from the Infosec IQ integration settings.');
    const pdfBuffer = await pdfToBuffer(doc);
    return { summary: { total_learners: 0 }, pdfBuffer };
  }

  // Fleet summary
  doc.fontSize(11).font('Helvetica-Bold').text('Fleet Summary');
  doc.moveDown(0.3);
  doc.font('Helvetica').fontSize(10);
  doc.text(`Total learners: ${t.total_learners}`);
  doc.text(`Fully trained (100% completion): ${t.fully_trained} (${Math.round((t.fully_trained / t.total_learners) * 100)}%)`);
  doc.text(`Average training completion: ${t.avg_completion_pct ?? '—'}%`);
  doc.text(`Average risk score: ${t.avg_risk_score ?? '—'}`);
  doc.text(`Average phishing susceptibility: ${t.avg_phishing_susc ?? '—'}%`);
  doc.moveDown(1);

  // Grade distribution
  doc.fontSize(13).font('Helvetica-Bold').text('Grade Distribution');
  doc.moveDown(0.3);
  if (!gradeRows.length) {
    doc.fontSize(10).font('Helvetica').fillColor('#666').text('No grade data available.').fillColor('#000');
  } else {
    renderTable(
      doc,
      ['Grade', 'Count', 'Average Completion %', 'Average Risk Score'],
      gradeRows.map(r => [r.letter_grade, r.count, `${r.avg_completion_pct ?? '—'}%`, r.avg_risk_score ?? '—']),
      [80, 70, 140, 120]
    );
  }
  doc.moveDown(1);

  // Campaigns
  doc.fontSize(13).font('Helvetica-Bold').text('Phishing Campaigns');
  doc.moveDown(0.3);
  if (!campaigns.length) {
    doc.fontSize(10).font('Helvetica').fillColor('#666').text('No campaigns found.').fillColor('#000');
  } else {
    renderTable(
      doc,
      ['Campaign Name', 'Type', 'Status', 'Sent', 'Clicks', 'Click %', 'Report %'],
      campaigns.map(c => [
        (c.name || '—').substring(0, 35),
        c.campaign_type || '—',
        c.status || '—',
        c.emails_sent ?? '—',
        c.clicks ?? '—',
        c.click_rate != null ? `${Number(c.click_rate).toFixed(1)}%` : '—',
        c.report_rate != null ? `${Number(c.report_rate).toFixed(1)}%` : '—',
      ]),
      [170, 65, 55, 40, 40, 55, 55]
    );
  }
  doc.moveDown(1);

  // High-risk learners
  doc.fontSize(13).font('Helvetica-Bold').text('High-Risk Learners (Grade D/F or Risk Score ≥ 70)');
  doc.moveDown(0.3);
  if (!highRisk.length) {
    doc.fontSize(10).font('Helvetica').fillColor('#666').text('No high-risk learners found.').fillColor('#000');
  } else {
    renderTable(
      doc,
      ['Name', 'Email', 'Grade', 'Risk Score', 'Completion %'],
      highRisk.map(r => [
        `${r.first_name || ''} ${r.last_name || ''}`.trim() || '—',
        r.email || '—',
        r.letter_grade || '—',
        r.risk_score != null ? Number(r.risk_score).toFixed(1) : '—',
        r.training_completion_pct != null ? `${Number(r.training_completion_pct).toFixed(1)}%` : '—',
      ]),
      [140, 160, 45, 70, 80]
    );
  }

  const pdfBuffer = await pdfToBuffer(doc);
  return {
    summary: {
      total_learners:     t.total_learners,
      fully_trained:      t.fully_trained,
      avg_completion_pct: t.avg_completion_pct,
      avg_risk_score:     t.avg_risk_score,
      high_risk_count:    highRisk.length,
      campaign_count:     campaigns.length,
    },
    pdfBuffer,
  };
}

// ---------------------------------------------------------------------------
// Device Fleet Health
// ---------------------------------------------------------------------------
async function generateDeviceFleetHealth() {
  const [{ rows: bySourceStatus }, { rows: stale }, { rows: flagged }] = await Promise.all([
    query(`SELECT source, status, COUNT(*)::int AS count FROM integration_devices GROUP BY source, status ORDER BY source, count DESC`),
    query(`SELECT source, COUNT(*)::int AS count FROM integration_devices WHERE last_seen < NOW() - INTERVAL '30 days' OR last_seen IS NULL GROUP BY source`),
    // Cross-source flag for statuses that explicitly mean "needs attention" —
    // names differ per integration (Snipe-IT's free-text status_labels vs
    // Google's fixed enum), so this is a substring match, not an exact one.
    query(
      `SELECT source, status, device_name, serial_number, last_seen FROM integration_devices
       WHERE status ~* 'missing|stolen|problem|repair'
       ORDER BY source, status`
    ),
  ]);

  const totalDevices = bySourceStatus.reduce((s, r) => s + r.count, 0);

  const doc = new PDFDocument({ margin: 50 });
  renderHeader(doc, 'Device Fleet Health Report');

  doc.fontSize(11).font('Helvetica-Bold').text(`Total tracked devices: ${totalDevices.toLocaleString()} across ${[...new Set(bySourceStatus.map(r => r.source))].length} sources`);
  doc.moveDown(1);

  doc.fontSize(13).font('Helvetica-Bold').text('By Source & Status');
  doc.moveDown(0.3);
  renderTable(doc, ['Source', 'Status', 'Count'], bySourceStatus.map(r => [r.source, r.status || '—', r.count]), [150, 220, 80]);
  doc.moveDown(1);

  doc.fontSize(13).font('Helvetica-Bold').text('Stale Devices (no check-in in 30+ days)');
  doc.moveDown(0.3);
  if (!stale.length) {
    doc.fontSize(10).font('Helvetica').fillColor('#666').text('None — every tracked device has checked in within the last 30 days.').fillColor('#000');
  } else {
    renderTable(doc, ['Source', 'Stale Count'], stale.map(r => [r.source, r.count]), [200, 100]);
  }
  doc.moveDown(1);

  doc.fontSize(13).font('Helvetica-Bold').text('Flagged for Attention (missing/stolen/repair/problem)');
  doc.moveDown(0.3);
  if (!flagged.length) {
    doc.fontSize(10).font('Helvetica').fillColor('#666').text('None flagged.').fillColor('#000');
  } else {
    renderTable(
      doc,
      ['Source', 'Status', 'Device', 'Serial'],
      flagged.map(r => [r.source, r.status, r.device_name || '—', r.serial_number || '—']),
      [90, 130, 130, 100]
    );
  }

  const pdfBuffer = await pdfToBuffer(doc);
  return {
    summary: {
      total_devices: totalDevices,
      stale_count: stale.reduce((s, r) => s + r.count, 0),
      flagged_count: flagged.length,
    },
    pdfBuffer,
  };
}

// ---------------------------------------------------------------------------
// ClassPulse Session Summary
// ---------------------------------------------------------------------------
async function generateClasspulseSession({ session_id }) {
  const data = await buildSessionReport(session_id);
  if (!data) throw new Error('Session not found');

  const { session, participation, students, questions, total_responses, flagged_count } = data;

  // Fetch option text for all MC/TF questions in this session's lesson
  const { rows: optionRows } = await query(
    `SELECT o.id, o.text, o.is_correct, o.question_id
     FROM classpulse_question_options o
     JOIN classpulse_questions q  ON q.id  = o.question_id
     JOIN classpulse_pages p      ON p.id  = q.page_id
     JOIN classpulse_sessions s   ON s.lesson_id = p.lesson_id
     WHERE s.id = $1
     ORDER BY o.question_id, o.position`,
    [session_id]
  );
  const optionsByQ = {};
  for (const o of optionRows) {
    (optionsByQ[o.question_id] ||= []).push(o);
  }

  const doc = new PDFDocument({ margin: 50 });
  renderHeader(doc, 'ClassPulse Session Report', `${session.lesson_title || 'Untitled lesson'}${session.class_name ? ' — ' + session.class_name : ''}`);

  // Session metadata
  doc.fontSize(10).font('Helvetica-Bold').text('Session Details').font('Helvetica');
  const started = session.started_at ? formatDateTime(session.started_at) : '—';
  const ended   = session.ended_at   ? formatDateTime(session.ended_at)   : 'In progress';
  doc.fontSize(9).text(`Teacher: ${session.teacher_name || '—'}`);
  doc.text(`Join Code: ${session.join_code || '—'}   Mode: ${session.mode || '—'}`);
  doc.text(`Started: ${started}   Ended: ${ended}   Duration: ${session.duration_minutes} min`);
  doc.moveDown(0.8);

  // Participation summary
  doc.fontSize(10).font('Helvetica-Bold').text('Participation').font('Helvetica');
  doc.fontSize(9).text(
    `${participation.responded} of ${participation.total_joined} students responded (${participation.participation_pct}%). ` +
    `Total responses: ${total_responses}. Flagged: ${flagged_count}.`
  );
  doc.moveDown(0.8);

  if (data.cards) {
    doc.fontSize(10).font('Helvetica-Bold').text('Flashcards').font('Helvetica').fontSize(9);
    for (const card of data.cards.list) doc.text(`${card.term}: ${card.known} of ${participation.responded} students know it`);
    doc.moveDown(0.8);
  }

  // Questions
  doc.fontSize(10).font('Helvetica-Bold').text('Questions & Responses').font('Helvetica');
  doc.moveDown(0.3);

  for (const q of questions) {
    if (doc.y > 700) doc.addPage();
    const typeLabel = { multiple_choice: 'MC', true_false: 'T/F', short_answer: 'SA', exit_ticket: 'Exit Ticket', draw: 'Draw', drag: 'Drag', number: 'Number', poll: 'Poll' }[q.question_type] || q.question_type;
    doc.fontSize(9).font('Helvetica-Bold').text(`[${typeLabel}] ${q.prompt}`, { continued: false });
    doc.font('Helvetica').fillColor('#555').text(`Page: ${q.page_title || '—'}  |  ${q.responses.length} response(s)`).fillColor('#000');
    doc.moveDown(0.3);

    const options = optionsByQ[q.question_id] || [];
    if (['multiple_choice', 'true_false', 'poll'].includes(q.question_type) && options.length > 0) {
      const total = q.responses.length;
      for (const opt of options) {
        const count = q.responses.filter(r => (r.option_ids || []).includes(opt.id)).length;
        const pct   = total > 0 ? Math.round((count / total) * 100) : 0;
        const marker = opt.is_correct ? '✓ ' : '   ';
        doc.fontSize(8).text(`  ${marker}${opt.text}: ${count} (${pct}%)`, { indent: 10 });
      }
    } else if (q.question_type === 'draw' || q.question_type === 'drag') {
      doc.fontSize(8).text('  Open the results of this session in ClassGuard to see the slides.', { indent: 10 });
    } else {
      // Short answer, number and exit ticket — list up to 15 responses
      const shown = q.responses.slice(0, 15);
      for (const r of shown) {
        const flag = r.is_flagged ? ' [FLAGGED]' : '';
        doc.fontSize(8).text(`  • ${(r.text_value ?? r.numeric_value ?? '').toString().trim()}${r.is_right ? ' (right)' : ''}${flag}`, { indent: 10 });
      }
      if (q.responses.length > 15) {
        doc.fontSize(8).fillColor('#888').text(`  … and ${q.responses.length - 15} more`, { indent: 10 }).fillColor('#000');
      }
    }
    doc.moveDown(0.5);
  }

  // Student roster
  if (students.length > 0) {
    if (doc.y > 620) doc.addPage();
    doc.fontSize(10).font('Helvetica-Bold').text('Student Roster').font('Helvetica').moveDown(0.3);
    renderTable(
      doc,
      ['Name', 'Email', 'Status', 'Joined'],
      students.map(s => [
        s.full_name || '—',
        s.email || '—',
        s.status,
        s.joined_at ? formatTime(s.joined_at) : '—',
      ]),
      [160, 180, 70, 100]
    );
  }

  const pdfBuffer = await pdfToBuffer(doc);
  return {
    summary: {
      session_id,
      lesson_title:      session.lesson_title,
      class_name:        session.class_name,
      teacher_name:      session.teacher_name,
      duration_minutes:  session.duration_minutes,
      total_joined:      participation.total_joined,
      responded:         participation.responded,
      participation_pct: participation.participation_pct,
      total_responses,
      flagged_count,
    },
    pdfBuffer,
  };
}

const REPORT_TYPES = {
  ipam_utilization: {
    label: 'Subnet Utilization',
    description: 'Per-subnet documented IP counts vs. total capacity, flagging anything at or over its alert threshold.',
    params: [],
    generate: generateIpamUtilization,
  },
  dns_filtering: {
    label: 'DNS Filtering Report',
    description: 'Query volume, block rate, top block reasons and domains, and cache hit rate for a date range — suitable for CIPA/E-rate documentation.',
    params: ['from', 'to'],
    places: true, // a role limited to some schools or OUs can make it
    generate: generateDnsFiltering,
  },
  device_fleet_health: {
    label: 'Device Fleet Health',
    description: 'Device counts by source/status across every integration (Google Admin, Mosyle, Snipe-IT), stale devices, and anything flagged missing/stolen/in repair.',
    params: [],
    generate: generateDeviceFleetHealth,
  },
  infoseciq_awareness: {
    label: 'Infosec IQ Cybersecurity Awareness',
    description: 'Fleet-wide training completion, grade distribution, phishing campaign results, and a list of high-risk learners (grade D/F or risk score ≥ 70).',
    params: [],
    generate: generateInfosecIqAwareness,
  },
  classpulse_session: {
    label: 'ClassPulse Session Summary',
    description: 'Per-session participation rate, per-question response breakdown, flagged responses, and student roster — suitable for instructional documentation.',
    params: ['session_id'],
    places: true,
    generate: generateClasspulseSession,
  },
};

async function runReport(type, params = {}) {
  const def = REPORT_TYPES[type];
  if (!def) throw new Error(`Unknown report type: ${type}`);
  await getTimeZone(); // dates in the PDF are the school's
  return def.generate(params);
}

module.exports = { REPORT_TYPES, runReport };
