// The filter for staff in Chrome away from school. At school the DNS filter does it.
//
// It has nothing to do with the students' policies, and never locks anything: no
// lessons, Penalty Box, tests or lock screens. Everyone who isn't a student counts as
// staff. What it blocks is only counted per day, never with a name or a site. Keep it
// that way: staff are told so.
//
// Only on the school's own computers. Chrome says so itself (lib/schoolDevice.js in
// the extension), because staff can sign in with their school account at home too.
const { query } = require('../db');
const events = require('../events');
const { isOn: isPassive } = require('./dryRun');
const { locationOf, schoolSubnets } = require('./studentLocation');
const { siteOf } = require('./pictureExceptions');
const siteAccess = require('./siteAccess');
const schoolTime = require('./schoolTime');
const { requestEmails } = require('./requestEmails');
const extensionKey = require('./extensionKey');

const SETTING  = 'staff_filter';
const ALWAYS   = 'adult'; // what the filter is for, so it can't be left out
const KEEP_DAYS = 7;      // how long Chrome can still show an answer
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fail = (status, message) => Object.assign(new Error(message), { status });

async function getSettings() {
  const { rows: [row] } = await query('SELECT value FROM settings WHERE key = $1', [SETTING]);
  let saved = {};
  try { saved = JSON.parse(row?.value || '{}') || {}; } catch { /* as if it was never set */ }
  return { on: saved.on === true, categories: [...new Set([ALWAYS, ...(Array.isArray(saved.categories) ? saved.categories : [])])] };
}

// Only what is sent changes.
async function saveSettings({ on, categories }) {
  const now = await getSettings();
  if (categories !== undefined) {
    if (!Array.isArray(categories)) throw fail(400, 'categories must be a list');
    const { rows } = await query('SELECT slug FROM website_categories WHERE slug = ANY($1::text[])', [categories.map(String)]);
    if (rows.length !== new Set(categories).size) throw fail(400, 'Unknown category');
  }
  const next = { on: on ?? now.on, categories: [...new Set([ALWAYS, ...(categories ?? now.categories)])] };
  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [SETTING, JSON.stringify(next)]);
  return overview();
}

// --- What Chrome gets -------------------------------------------------------------
// The name is shown in the extension's own window.
const OPEN = {
  id: 'staff', staff: true, name: 'Staff', mode: 'open', defaultAction: 'allow', resolvedAllowDomains: [], resolvedDenyDomains: [],
  blockedCategories: [], blocklistIds: [], resolvedUrlRules: [], youtubeAllowVideos: [], youtubeBlockVideos: [], imageCheck: null,
};

// Without documented school networks nobody can tell where a computer is. Then the
// filter also works at school, next to the DNS filter.
const isAway = async ip => (await locationOf(ip)) !== 'on_campus';

async function rulesFor(userId, { categories }) {
  const { withChromeSites } = require('./policyResolver'); // it needs siteAccess.js first
  const [{ rows: sites }, { rows: asked }, opened] = await Promise.all([
    query('SELECT host, action FROM staff_filter_sites'),
    query(`SELECT host FROM staff_site_requests WHERE user_id = $1 AND status = 'approved' AND open_until > NOW()`, [userId]),
    siteAccess.openFor(userId),
  ]);
  const hosts = action => sites.filter(s => s.action === action).map(s => s.host);
  return withChromeSites({
    ...OPEN, name: 'Staff Filter', mode: 'standard', blockedCategories: categories, resolvedDenyDomains: hosts('block'),
    resolvedAllowDomains: [...new Set([...hosts('allow'), ...asked.map(r => r.host), ...siteAccess.stillOpen(opened)])],
  });
}

// schoolDevice: what Chrome says about the computer.
async function policyFor(userId, { ip, schoolDevice }) {
  if (!schoolDevice) return OPEN;
  const settings = await getSettings();
  if (!settings.on || !(await isAway(ip)) || await isPassive(userId)) return OPEN;
  return rulesFor(userId, settings);
}

// Chrome only asks on a school computer, and while the filter is on.
async function blocks(userId, address, ip) {
  const policy = await policyFor(userId, { ip, schoolDevice: true });
  return !!await require('./passiveMode').reasonUnder(policy, address);
}
async function mayOpen(userId, address, ip) {
  const blocked = await blocks(userId, address, ip);
  return { blocked, seconds: blocked ? 0 : 300 };
}

// The block page was shown. Only adds one to the day.
async function countBlock(userId, address, ip) {
  const stillBlocked = await blocks(userId, address, ip);
  if (stillBlocked) {
    const { date } = schoolTime.clock(new Date(), await schoolTime.getTimeZone());
    await query(
      `INSERT INTO staff_filter_days (day, blocked) VALUES ($1, 1)
       ON CONFLICT (day) DO UPDATE SET blocked = staff_filter_days.blocked + 1`, [date]);
  }
  return { stillBlocked };
}

// --- The page ---------------------------------------------------------------------
async function overview() {
  const [settings, { rows: categories }, { rows: sites }, { rows: [count] }, passive, subnets, id] = await Promise.all([
    getSettings(),
    query('SELECT slug, name FROM website_categories ORDER BY name'),
    query(`SELECT s.id, s.host, s.action, s.created_at, u.full_name AS created_by_name
           FROM staff_filter_sites s LEFT JOIN users u ON u.id = s.created_by ORDER BY s.host`),
    query('SELECT COALESCE(SUM(blocked), 0)::int AS blocked FROM staff_filter_days WHERE day > CURRENT_DATE - 30'),
    isPassive(),
    schoolSubnets(),
    extensionId(),
  ]);
  return {
    on: settings.on, blocked_30_days: count.blocked, passive, knows_school: subnets.length > 0, has_extension: !!id, sites,
    categories: categories.map(c => ({ ...c, blocked: settings.categories.includes(c.slug), always: c.slug === ALWAYS })),
  };
}

async function addSite({ domain, action, userId }) {
  if (!['block', 'allow'].includes(action)) throw fail(400, 'action must be block or allow');
  await query(
    `INSERT INTO staff_filter_sites (host, action, created_by) VALUES ($1, $2, $3)
     ON CONFLICT (host) DO UPDATE SET action = EXCLUDED.action, created_by = EXCLUDED.created_by, created_at = NOW()`, [siteOf(domain), action, userId]);
  return overview();
}
async function removeSite(id) {
  if (!UUID.test(id) || !(await query('DELETE FROM staff_filter_sites WHERE id = $1', [id])).rowCount) throw fail(404, 'That site is no longer in the list');
  return overview();
}

// --- Requests ---------------------------------------------------------------------
async function ask(userId, { domain, reason }) {
  if (!(await getSettings()).on) throw fail(409, 'The staff filter is off');
  const host = siteOf(domain);
  const { rowCount } = await query(
    `INSERT INTO staff_site_requests (user_id, host, reason) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [userId, host, (typeof reason === 'string' && reason.trim().slice(0, 2000)) || null]);
  if (!rowCount) throw fail(409, 'You already asked for this site. You will see the answer here in Chrome.');
  return { ok: true };
}

const PAGE = 50;
// status: 'pending', 'open' (approved and still open) or 'answered'.
const WHICH = {
  pending: `r.status = 'pending'`,
  open: `r.status = 'approved' AND r.open_until > NOW()`,
  answered: `r.status <> 'pending'`,
};
async function requests({ status = 'pending', page = 1 }) {
  if (!Object.hasOwn(WHICH, status)) throw fail(400, 'Unknown status');
  const skip = (Math.max(parseInt(page, 10) || 1, 1) - 1) * PAGE;
  const { rows } = await query(
    `SELECT r.id, r.host, r.reason, r.status, r.requested_at, r.reviewed_at, r.open_until, r.answer_message,
            COALESCE(r.open_until > NOW(), false) AS is_open, COALESCE(u.full_name, u.email) AS name, b.full_name AS reviewed_by_name,
            COUNT(*) OVER ()::int AS total
     FROM staff_site_requests r JOIN users u ON u.id = r.user_id LEFT JOIN users b ON b.id = r.reviewed_by
     WHERE ${WHICH[status]} ORDER BY COALESCE(r.reviewed_at, r.requested_at) DESC LIMIT ${PAGE} OFFSET $1`, [skip]);
  return { requests: rows.map(({ total, ...r }) => r), total: rows[0]?.total || 0, page_size: PAGE };
}
const waitingCount = async () => (await query(`SELECT COUNT(*)::int AS count FROM staff_site_requests WHERE status = 'pending'`)).rows[0];

// Their Chrome picks it up at once, not at the next refresh.
const tell = userId => events.emit('policy:updated', { studentId: userId });

// Any category can be opened: an adult may need it for their work, and someone with
// this permission decides. It always ends by itself.
async function answer(id, { status, duration, message, userId }) {
  if (!['approved', 'denied'].includes(status)) throw fail(400, 'status must be approved or denied');
  if (!UUID.test(id)) throw fail(404, 'Request not found');
  if (status === 'approved' && duration === 'forever') throw fail(400, 'Choose how long the site stays open');
  const until = status === 'approved' ? await siteAccess.endOf(duration) : null;
  const { rows: [row] } = await query(
    `UPDATE staff_site_requests SET status = $2, reviewed_by = $3, reviewed_at = NOW(), open_until = $4, answer_message = $5
     WHERE id = $1 AND status = 'pending' RETURNING user_id`,
    [id, status, userId, until, (typeof message === 'string' && message.trim().slice(0, 500)) || null]);
  if (!row) throw fail(409, 'Someone already answered this request');
  if (until) tell(row.user_id);
  return { ok: true };
}
async function close(id) {
  const { rows: [row] } = UUID.test(id) ? await query(
    `UPDATE staff_site_requests SET open_until = NOW() WHERE id = $1 AND open_until > NOW() RETURNING user_id`, [id]) : { rows: [] };
  if (!row) throw fail(404, 'That site is already closed');
  tell(row.user_id);
  return { ok: true };
}

// Answers Chrome hasn't shown yet, like the ones in unblockNotices.js.
async function answersFor(userId) {
  const { rows } = await query(
    `SELECT id, host, status, open_until, answer_message, COALESCE(open_until > NOW(), false) AS open FROM staff_site_requests
     WHERE user_id = $1 AND status <> 'pending' AND answer_seen_at IS NULL AND reviewed_at > NOW() - make_interval(days => $2)
     ORDER BY reviewed_at LIMIT 5`, [userId, KEEP_DAYS]);
  return rows.map(r => ({
    id: r.id, domain: r.host, kind: 'site', status: r.status, open: r.open, message: r.answer_message,
    text: r.open ? `${r.host} is open for you until ${schoolTime.formatDateTime(r.open_until)}.`
      : `Your request to open ${r.host} ${r.status === 'approved' ? 'was approved, but that time is over' : 'wasn\'t approved'}.`,
  }));
}
const markSeen = (userId, ids) => query(
  `UPDATE staff_site_requests SET answer_seen_at = NOW()
   WHERE user_id = $1 AND id::text = ANY($2::text[]) AND status <> 'pending' AND answer_seen_at IS NULL`,
  [userId, (Array.isArray(ids) ? ids : []).slice(0, 20).map(String)]);

// Emails only say how many are waiting. Who and which site is on the page, for people
// with the permission.
const emails = requestEmails({
  name: 'staff-filter', emailsKey: 'staff_request_emails', errorKey: 'staff_request_email_error',
  waitKey: 'classguard:staff-filter:wait', table: 'staff_site_requests',
  waiting: async () => (await query(
    `SELECT id FROM staff_site_requests WHERE status = 'pending' AND emailed_at IS NULL AND requested_at > NOW() - INTERVAL '1 day'`)).rows,
  compose: (rows) => {
    const what = rows.length === 1 ? 'A staff member asked' : `${rows.length} requests from staff are waiting`;
    return {
      subject: `[ClassHawk] ${what}${rows.length === 1 ? ' for a website' : ''}`,
      text: `${what}${rows.length === 1 ? ' for a website that is blocked away from school' : ' for websites that are blocked away from school'}.\n\nAnswer under Staff Filter > Requests in ClassHawk.`,
    };
  },
});

// --- Marking Macs and PCs -----------------------------------------------------------
const extensionId = async () => extensionKey.publicId()
  || (await query('SELECT value FROM settings WHERE key = $1', [extensionKey.ID_SETTING])).rows[0]?.value || null;

// A setting for the whole computer, next to the ones from Google Admin: Chrome
// combines the two. It tells the extension that the computer is the school's.
async function mark(system) {
  const id = await extensionId();
  if (!/^[a-p]{32}$/.test(id || '')) throw fail(409, 'ClassHawk\'s Chrome extension isn\'t ready yet. Look under Integrations > Chrome Extension.');
  if (system === 'windows') {
    return {
      name: 'ClassHawk_School_Computer.reg', type: 'text/plain',
      content: ['Windows Registry Editor Version 5.00', '', `[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome\\3rdparty\\extensions\\${id}\\policy]`, '"schoolDevice"=dword:00000001', ''].join('\r\n'),
    };
  }
  if (system !== 'mac') throw fail(404, 'Unknown kind of computer');
  return {
    name: 'ClassHawk_School_Computer.mobileconfig', type: 'application/x-apple-aspen-config',
    content: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadVersion</key><integer>1</integer>
  <key>PayloadScope</key><string>System</string>
  <key>PayloadIdentifier</key><string>app.classhawk.school-computer</string>
  <key>PayloadUUID</key><string>7C2B5B0E-3C1D-4B7E-9E55-6A0F1D2C4411</string>
  <key>PayloadDisplayName</key><string>ClassHawk School Computer</string>
  <key>PayloadDescription</key><string>Tells ClassHawk in Chrome that this Mac belongs to the school.</string>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadType</key><string>com.google.Chrome.extensions.${id}</string>
      <key>PayloadVersion</key><integer>1</integer>
      <key>PayloadIdentifier</key><string>app.classhawk.school-computer.chrome</string>
      <key>PayloadUUID</key><string>7C2B5B0E-3C1D-4B7E-9E55-6A0F1D2C4412</string>
      <key>PayloadDisplayName</key><string>ClassHawk Chrome Extension</string>
      <key>schoolDevice</key><true/>
    </dict>
  </array>
</dict>
</plist>
`,
  };
}

module.exports = {
  getSettings, saveSettings, policyFor, mayOpen, countBlock, overview, addSite, removeSite, ask, requests, waitingCount, answer, close,
  answersFor, markSeen, emailNew: emails.emailNew, emailSettings: emails.getSettings, setEmails: emails.setEmails, mark,
};
