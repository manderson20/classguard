// How staff use ClassGuard, for Overview > ClassGuard Usage and for Zabbix.
//
// Most of it is counted from records the features keep anyway, so it reaches back
// to before this page existed. Only the pages people open are counted here
// (page_use). Students are never in it.
//
// TO COUNT A NEW FEATURE: add it to FEATURES with a query that gives who and when.
// A new page needs a line in PAGES; test/usage.test.js fails until it has one.
const { query } = require('../db');
const { andReach, limitsOf } = require('./places');
const { can } = require('./permissions');
const schoolTime = require('./schoolTime');
const { noFormula } = require('./spreadsheet');

const VIEW = 'staff_analytics.view';
const KEEP_DAYS = 760; // this school year and the one before

// sql: a row per use, with user_id and at. {in} limits a time column to the days
// that are asked for. unit: what one row is.
const FEATURES = [
  { key: 'live_class', name: 'Live Class', unit: ['class', 'classes'], metric: 'Classes started by a teacher',
    sql: 'SELECT teacher_id AS user_id, started_at AS at FROM lesson_sessions WHERE NOT auto_started AND {in started_at}' },
  { key: 'filters', name: 'Filters', unit: ['class', 'classes'], metric: 'Classes started with a filter',
    sql: 'SELECT teacher_id, started_at FROM lesson_sessions WHERE NOT auto_started AND filter_id IS NOT NULL AND {in started_at}' },
  { key: 'screen_locks', name: 'Screen Locks', unit: ['student locked', 'students locked'], metric: 'Student screens locked by staff',
    sql: 'SELECT staff_id, locked_at FROM screen_lock_history WHERE admin_id IS NULL AND {in locked_at}' },
  { key: 'student_screens', name: 'Student Screens', unit: ['screen opened', 'screens opened'], metric: 'Live student screens opened by staff',
    sql: `SELECT teacher_id, created_at FROM teacher_actions WHERE action_type = 'live_view' AND {in created_at}
          UNION ALL SELECT viewer_id, created_at FROM device_view_audit WHERE action = 'live_view_started' AND {in created_at}` },
  { key: 'classpulse', name: 'WingBeat', unit: ['session', 'sessions'], metric: 'ClassPulse sessions started',
    sql: 'SELECT teacher_id, started_at FROM classpulse_sessions WHERE NOT is_practice AND {in started_at}' },
  { key: 'chat', name: 'Chat', unit: ['message', 'messages'], metric: 'Chat messages sent by staff',
    sql: 'SELECT sender_id, created_at FROM chat_messages WHERE {in created_at}' },
  { key: 'unblock_requests', name: 'Unblock Requests', unit: ['asked or answered', 'asked or answered'], metric: 'Unblock requests asked or answered by staff',
    sql: `SELECT student_id, requested_at FROM unblock_requests WHERE {in requested_at}
          UNION ALL SELECT reviewed_by, reviewed_at FROM unblock_requests WHERE {in reviewed_at}` },
  { key: 'penalty_box', name: 'Penalty Box', unit: ['requested or placed', 'requested or placed'], metric: 'Penalty Box requests and placements by staff',
    sql: `SELECT requested_by, requested_at FROM penalty_box_requests WHERE {in requested_at}
          UNION ALL SELECT p.placed_by, p.placed_at FROM penalty_box p
            WHERE {in p.placed_at} AND NOT EXISTS (SELECT 1 FROM penalty_box_requests r WHERE r.penalty_box_id = p.id)` },
  { key: 'lockdown_tests', name: 'Lockdown Tests', unit: ['student tested', 'students tested'], metric: 'Students put in a lockdown test',
    sql: 'SELECT teacher_id, started_at FROM lockdown_sessions WHERE {in started_at}' },
  { key: 'override_codes', name: 'Override Codes', unit: ['code used', 'codes used'], metric: 'Staff override codes used',
    sql: 'SELECT staff_id, used_at FROM staff_override_log WHERE ok AND {in used_at}' },
];
const FEATURE = new Map(FEATURES.map(f => [f.key, f]));

// What a page is called in the counts. The longest address that fits wins, so a
// page under another one counts with it.
const PAGES = {
  '/help': 'Help Center', '/classes': 'Classes', '/filters': 'Filters', '/penalty-box': 'Penalty Box', '/mac-app-use': 'App Use',
  '/override-code': 'Override Code', '/phone-directory': 'Phone Directory', '/lockdown': 'Lockdown Tests', '/classpulse': 'WingBeat',
  '/admin': 'Dashboard', '/admin/usage': 'ClassHawk Usage', '/admin/screen-time': 'Screen Time', '/admin/users': 'Users',
  '/admin/policies': 'Policies', '/admin/policy-map': 'Policy Map', '/admin/filter-groups': 'Filter Groups', '/admin/groups': 'Groups',
  '/admin/blocklists': 'Blocklists', '/admin/categories': 'Categories', '/admin/import-websites': 'Import Website List', '/admin/site-review': 'Site Review',
  '/admin/unblurred-pictures': 'Unblurred Pictures', '/admin/passive-mode': 'Passive Mode', '/admin/screenshots': 'Screenshots',
  '/admin/browser-history': 'Browser History', '/admin/web-activity': 'Web Activity', '/admin/chat': 'Chat Audit', '/admin/ai-chats': 'AI Chats', '/admin/device-view-audit': 'Device View Audit',
  '/admin/impersonation-audit': 'Impersonation Audit', '/admin/ai': 'AI Classifier', '/admin/safety-alerts': 'Safety Alerts',
  '/admin/filter-bypass': 'Filter Bypass Alerts', '/admin/school-filters': 'School Filters', '/admin/unblock-requests': 'Unblock Requests', '/admin/staff-filter': 'Staff Filter',
  '/admin/infoseciq': 'Infosec IQ', '/admin/classpulse': 'WingBeat Admin', '/admin/student-cards': 'Student Cards',
  '/admin/dns/logs': 'DNS Logs', '/admin/dns/stats': 'DNS Statistics', '/admin/dns/records': 'DNS Records', '/admin/radius': 'Network Access (RADIUS)',
  '/admin/ipam': 'IP Address Management', '/admin/dhcp': 'DHCP', '/admin/dhcpv6': 'DHCPv6', '/admin/windows-import': 'Windows Import',
  '/admin/network': 'Network Infrastructure', '/admin/network-tools': 'Network Tools', '/admin/phones': 'Phone System',
  '/fleet': 'Device Fleet', '/fleet/devices': 'All Devices', '/fleet/chromebooks': 'Chromebooks', '/fleet/apple': 'Apple Devices',
  '/fleet/cross-sync': 'Cross-System Sync', '/fleet/offline': 'Offline Devices', '/fleet/lifecycle': 'Lifecycle & Warranty',
  '/fleet/unprotected': 'Unprotected Devices', '/fleet/mac-app': 'Mac App', '/fleet/pc-app': 'Windows & Linux App', '/fleet/mac-app-use': 'App Use',
  '/fleet/override-codes': 'Staff Override Codes',
  '/admin/roster': 'Roster Sync', '/admin/bell-schedule': 'Bell Schedule', '/admin/integrations': 'Integrations', '/admin/ha': 'High Availability',
  '/admin/system-updates': 'System Updates', '/admin/vpn': 'VPN', '/admin/ntp': 'Time Server (NTP)', '/admin/system-health': 'System Health',
  '/admin/backup': 'Backup & Restore', '/admin/security-scan': 'Security Scan', '/admin/reports': 'Reports', '/admin/lost-mode': 'Lost Mode',
  '/admin/settings': 'Settings', '/admin/custom-roles': 'Roles & Permissions',
};
const ADDRESSES = Object.keys(PAGES).sort((a, b) => b.length - a.length);
function pageName(address) {
  if (typeof address !== 'string') return null;
  const at = ADDRESSES.find(p => address === p || address.startsWith(`${p}/`));
  // Only the Dashboard itself: an admin page that isn't on the list is unknown.
  return at && !(at === '/admin' && address !== '/admin') ? PAGES[at] : null;
}

async function opened(userId, address) {
  const page = pageName(address);
  if (!page) return false;
  const { date } = schoolTime.clock(new Date(), await schoolTime.getTimeZone());
  await query(
    `INSERT INTO page_use (user_id, day, page) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, day, page) DO UPDATE SET opened = page_use.opened + 1, last_at = NOW()`, [userId, date, page]);
  return true;
}

const prune = () => query('DELETE FROM page_use WHERE day < CURRENT_DATE - $1::int', [KEEP_DAYS]);

// --- Reading ------------------------------------------------------------------

const between = (sql, from, to) => sql.replace(/\{in ([\w.]+)\}/g, (_, column) => `${column} >= ${from} AND ${column} < ${to}`);
// Every use of every feature from $1 to $2, and the pages that were opened.
const USES = `uses(user_id, at, feature, n) AS (
  ${FEATURES.map(f => `SELECT x.*, '${f.key}', 1 FROM (${between(f.sql, '$1::timestamptz', '$2::timestamptz')}) x`).join('\n  UNION ALL ')}
  UNION ALL SELECT user_id, last_at, NULL, opened FROM page_use WHERE last_at >= $1::timestamptz AND last_at < $2::timestamptz)`;

// Anyone with a staff account that is on.
const STAFF = "u.role <> 'student' AND u.is_active IS NOT FALSE";

// The days that are asked for: 7, 30 or the school year, which starts on August 1.
// Whole days of the school, and today so far. before: as many days before that.
async function period(name) {
  const zone  = await schoolTime.getTimeZone();
  const today = schoolTime.clock(new Date(), zone).date;
  const [year, month] = today.split('-').map(Number);
  const yearStart = `${month >= 8 ? year : year - 1}-08-01`;
  const days = name === '7' ? 7 : name === 'year' ? null : 30;
  const { rows: [p] } = await query(
    `SELECT d.first::timestamp AT TIME ZONE $3 AS "from", NOW() + INTERVAL '1 minute' AS "to",
            (d.first - $2::int)::timestamp AT TIME ZONE $3 AS before, $4::date::timestamp AT TIME ZONE $3 AS year_start
     FROM (SELECT CASE WHEN $2::int IS NULL THEN $4::date ELSE $1::date - $2::int + 1 END AS first) d`, [today, days, zone, yearStart]);
  return { ...p, name: days ? String(days) : 'year', zone };
}

// SQL for the staff this person may see, in one building when one is chosen.
function staffIn(user, school, values) {
  const reach = andReach(user, VIEW, 'u.id', values);
  if (!school) return STAFF + reach;
  values.push(school);
  return `${STAFF}${reach} AND EXISTS (SELECT 1 FROM user_schools us WHERE us.user_id = u.id AND us.school_id = $${values.length}::uuid)`;
}

async function buildings(user) {
  // A limited role only hears about its own schools, also when someone there works in two.
  const only = can(user, VIEW) ? null : limitsOf(user, VIEW)?.schools || [];
  return (await query('SELECT id, name FROM schools WHERE is_active AND ($1::uuid[] IS NULL OR id = ANY($1)) ORDER BY name', [only])).rows;
}

async function overview(user, { days, school }) {
  const p = await period(days);
  const places = await buildings(user);
  const year = [p.year_start, p.to, p.zone];
  const now  = [p.from, p.to, places.map(s => s.id)];
  const both = () => [p.before || p.from, p.to, p.from]; // staffIn() adds to it
  const [forTotal, forFeatures] = [both(), both()];
  const [{ rows: weeks }, { rows: [total] }, { rows: features }, { rows: byBuilding }, { rows: pages }, { rows: [first] }] = await Promise.all([
    query(`WITH ${USES}, staff AS (SELECT u.id FROM users u WHERE ${staffIn(user, school, year)})
           SELECT to_char(w, 'YYYY-MM-DD') AS week, COUNT(DISTINCT x.user_id)::int AS staff
           FROM generate_series(date_trunc('week', $1::timestamptz AT TIME ZONE $3), date_trunc('week', $2::timestamptz AT TIME ZONE $3), '7 days') w
           LEFT JOIN (SELECT user_id, date_trunc('week', at AT TIME ZONE $3) AS at FROM uses WHERE user_id IN (SELECT id FROM staff)) x ON x.at = w
           GROUP BY w ORDER BY w`, year),
    query(`WITH ${USES}, staff AS (SELECT u.id FROM users u WHERE ${staffIn(user, school, forTotal)})
           SELECT (SELECT COUNT(*) FROM staff)::int AS staff,
                  COUNT(DISTINCT user_id) FILTER (WHERE at >= $3::timestamptz)::int AS used,
                  COUNT(DISTINCT user_id) FILTER (WHERE at < $3::timestamptz)::int AS used_before
           FROM uses WHERE user_id IN (SELECT id FROM staff)`, forTotal),
    query(`WITH ${USES}, staff AS (SELECT u.id FROM users u WHERE ${staffIn(user, school, forFeatures)})
           SELECT feature, COUNT(DISTINCT user_id) FILTER (WHERE at >= $3::timestamptz)::int AS staff,
                  COUNT(*) FILTER (WHERE at >= $3::timestamptz)::int AS uses, COUNT(*) FILTER (WHERE at < $3::timestamptz)::int AS before
           FROM uses WHERE feature IS NOT NULL AND user_id IN (SELECT id FROM staff) GROUP BY feature`, forFeatures),
    query(`WITH ${USES}, staff AS (SELECT u.id FROM users u WHERE ${staffIn(user, school, now)})
           SELECT s.id, s.name, COUNT(DISTINCT us.user_id)::int AS staff,
                  COUNT(DISTINCT us.user_id) FILTER (WHERE us.user_id IN (SELECT user_id FROM uses))::int AS used
           FROM schools s JOIN user_schools us ON us.school_id = s.id AND us.user_id IN (SELECT id FROM staff)
           WHERE s.id = ANY($3::uuid[]) GROUP BY s.id ORDER BY s.name`, now),
    (() => {
      const values = [p.from, p.to];
      return query(`SELECT page, COUNT(DISTINCT user_id)::int AS staff, SUM(opened)::int AS uses FROM page_use
                    WHERE last_at >= $1 AND last_at < $2 AND user_id IN (SELECT u.id FROM users u WHERE ${staffIn(user, school, values)})
                    GROUP BY page ORDER BY staff DESC, uses DESC, page`, values);
    })(),
    // Before this, only use that left a record is known.
    query("SELECT to_char(MIN(day), 'YYYY-MM-DD') AS day FROM page_use"),
  ]);
  const counted = new Map(features.map(f => [f.feature, f]));
  return {
    days: p.name, staff: total.staff, used: total.used, used_before: p.before ? total.used_before : null,
    weeks, pages, pages_since: first.day, schools: places,
    buildings: school ? byBuilding.filter(b => b.id === school) : byBuilding,
    features: FEATURES.map(({ key, name, unit }) => {
      const { staff = 0, uses = 0, before = 0 } = counted.get(key) || {};
      return { key, name, unit, staff, uses, before: p.before ? before : null };
    }).sort((a, b) => b.staff - a.staff || b.uses - a.uses),
  };
}

// Everyone on the staff, with what they did in these days. Last used looks back two
// years. Device activity is the share of scheduled class time that students were
// active on a device (services/teacherUtilization.js).
async function people(user, { days, school }) {
  const p = await period(days);
  const values = [new Date(Date.now() - KEEP_DAYS * 86_400_000), p.to, p.from, p.zone];
  const { rows } = await query(
    `WITH ${USES}, staff AS (SELECT u.* FROM users u WHERE ${staffIn(user, school, values)}),
     mine AS (SELECT user_id, feature, MAX(at) AS last, COUNT(*) FILTER (WHERE at >= $3::timestamptz)::int AS n
              FROM uses WHERE user_id IN (SELECT id FROM staff) GROUP BY 1, 2)
     SELECT s.id, s.full_name, s.email, s.photo_url,
            (SELECT COALESCE(array_agg(DISTINCT sc.name), '{}') FROM user_schools us JOIN schools sc ON sc.id = us.school_id AND sc.is_active WHERE us.user_id = s.id) AS schools,
            (SELECT MAX(last) FROM mine WHERE user_id = s.id) AS last_used_at,
            (SELECT COALESCE(json_object_agg(feature, n), '{}') FROM mine WHERE user_id = s.id AND feature IS NOT NULL AND n > 0) AS uses,
            EXISTS (SELECT 1 FROM mine WHERE user_id = s.id AND n > 0) AS used,
            (SELECT COUNT(*) FROM classes c WHERE c.teacher_id = s.id AND c.is_active IS NOT FALSE)::int AS classes,
            (SELECT COUNT(DISTINCT m.student_id) FROM classes c JOIN class_members m ON m.class_id = c.id WHERE c.teacher_id = s.id AND c.is_active IS NOT FALSE)::int AS students,
            (SELECT ROUND(100.0 * SUM(t.active_student_seconds) / NULLIF(SUM(t.enrolled_count * t.period_seconds::bigint), 0))::int
             FROM teacher_period_utilization t WHERE t.teacher_id = s.id AND t.school_date >= ($3::timestamptz AT TIME ZONE $4)::date) AS device_activity
     FROM staff s ORDER BY COALESCE(s.full_name, s.email), s.id`, values);
  const allowed = new Set((await buildings(user)).map(s => s.name));
  return {
    days: p.name, schools: await buildings(user), features: FEATURES.map(({ key, name, unit }) => ({ key, name, unit })),
    people: rows.map(r => ({
      ...r, schools: r.schools.filter(name => allowed.has(name)),
      most: Object.entries(r.uses).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key]) => FEATURE.get(key).name),
    })),
  };
}

const table = (rows) => '\uFEFF' + rows.map(row => row.map(v => `"${noFormula(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');

async function overviewCsv(user, filters) {
  const o = await overview(user, filters);
  return table([
    ['What', 'Staff who used it', 'How much', 'Of what'],
    ['Any part of ClassHawk', o.used, '', `of ${o.staff} staff`],
    ...o.buildings.map(b => [`Building: ${b.name}`, b.used, '', `of ${b.staff} staff`]),
    ...o.features.map(f => [f.name, f.staff, f.uses, f.unit[1]]),
    ...o.pages.map(x => [`Page: ${x.page}`, x.staff, x.uses, 'times opened']),
    ...o.weeks.map(w => [`Week of ${w.week}`, w.staff]),
  ]);
}

async function peopleCsv(user, filters) {
  const { people: list } = await people(user, filters);
  return table([
    ['Name', 'Email', 'Buildings', 'Last used', 'Classes', 'Students', 'Student device activity %', ...FEATURES.map(f => `${f.name} (${f.unit[1]})`)],
    ...list.map(x => [x.full_name, x.email, x.schools.join('; '), x.last_used_at ? schoolTime.formatDateTime(x.last_used_at) : 'Never', x.classes, x.students, x.device_activity,
      ...FEATURES.map(f => x.uses[f.key] || 0)]),
  ]);
}

// For Zabbix: counts only, for the whole district.
async function totals() {
  const { rows: [t] } = await query(
    `WITH ${USES}, staff AS (SELECT u.id FROM users u WHERE ${STAFF})
     SELECT (SELECT COUNT(*) FROM staff)::int AS usage_staff_accounts,
            COUNT(DISTINCT user_id) FILTER (WHERE at > NOW() - INTERVAL '24 hours')::int AS usage_staff_24h,
            COUNT(DISTINCT user_id) FILTER (WHERE at > NOW() - INTERVAL '7 days')::int AS usage_staff_7d,
            COUNT(DISTINCT user_id)::int AS usage_staff_30d,
            ${FEATURES.map(f => `COUNT(*) FILTER (WHERE feature = '${f.key}' AND at > NOW() - INTERVAL '24 hours')::int AS usage_${f.key}_24h`).join(',\n            ')}
     FROM uses WHERE user_id IN (SELECT id FROM staff)`, [new Date(Date.now() - 30 * 86_400_000), new Date(Date.now() + 60_000)]);
  return t;
}

module.exports = { FEATURES, PAGES, pageName, opened, prune, overview, people, overviewCsv, peopleCsv, totals, staffIn, period, buildings, table };
