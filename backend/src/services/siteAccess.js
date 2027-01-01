// Blocked sites opened for a class, a group or one person, by approving an
// unblock request. The Chrome extension gets them in the allow list of the
// person's policy, and DNS opens them for the device that person is signed in on.
// Like an override code they don't open anything during a Focus lesson, the
// Penalty Box or a lockdown test, and can't open categories schools must block.
const { query, withTransaction } = require('../db');
const events = require('../events');
const schoolTime = require('./schoolTime');
const { siteOf } = require('./pictureExceptions');

const TARGETS = { class: 'class_id', group: 'group_id', student: 'student_id' };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const HOURS = { '1h': 1, '4h': 4, '7d': 7 * 24 };

const fail = (status, message) => Object.assign(new Error(message), { status });

// Blocked by law (the Children's Internet Protection Act). Mirrors the
// categories migration 018 blocks by default.
const CIPA_SLUGS = [
  'adult', 'violence', 'weapons', 'gambling',
  'drugs_alcohol', 'hate_speech', 'phishing', 'malware',
];

// The category that counts for a site is the one DNS uses: the closest address
// that has one, and there the surest entry, so a category set by hand wins.
async function mustStayBlocked(host) {
  const parts = host.toLowerCase().split('.');
  const { rows: [row] } = await query(
    `SELECT wc.slug FROM domain_categories dc JOIN website_categories wc ON wc.id = dc.category_id
     WHERE dc.domain = ANY($1::text[])
     ORDER BY length(dc.domain) DESC, COALESCE(dc.is_override, false) DESC, dc.confidence DESC, wc.slug LIMIT 1`,
    [parts.slice(0, -1).map((_, i) => parts.slice(i).join('.'))]
  );
  return CIPA_SLUGS.includes(row?.slug);
}

// [{ host, until }], until is null when it has no end. Ended classes don't count.
async function openFor(userId) {
  const { rows } = await query(
    `SELECT host, CASE WHEN bool_or(expires_at IS NULL) THEN NULL ELSE MAX(expires_at) END AS until
     FROM site_access a
     WHERE (expires_at IS NULL OR expires_at > NOW())
       AND (a.student_id = $1
         OR a.group_id IN (SELECT group_id FROM group_members WHERE user_id = $1)
         OR a.class_id IN (SELECT c.id FROM class_members cm JOIN classes c ON c.id = cm.class_id
                           WHERE cm.student_id = $1 AND c.is_active))
     GROUP BY host ORDER BY host`, [userId]);
  return rows;
}

async function endOf(duration) {
  if (duration === 'forever') return null;
  if (duration === 'today') {
    const { date } = schoolTime.clock(new Date(), await schoolTime.getTimeZone());
    return schoolTime.dayEdge(date, { end: true });
  }
  if (!Object.hasOwn(HOURS, duration)) throw fail(400, 'Choose how long the site stays open');
  return new Date(Date.now() + HOURS[duration] * 3_600_000);
}

// Lets their devices know, so nobody waits for the next refresh.
async function refresh({ class_id: classId, group_id: groupId, student_id: studentId }) {
  // Required here because policyResolver.js needs openFor().
  const { invalidatePolicy } = require('./policyResolver');
  const { rows } = await query(
    `SELECT student_id AS id FROM class_members WHERE class_id = $1
     UNION SELECT user_id FROM group_members WHERE group_id = $2
     UNION SELECT $3::uuid WHERE $3::uuid IS NOT NULL`, [classId, groupId, studentId]);
  for (const { id } of rows) {
    await invalidatePolicy(id);
    events.emit('policy:updated', { studentId: id });
  }
}

const NAMES = {
  class:   `SELECT name FROM classes WHERE id = $1 AND is_active`,
  group:   `SELECT name FROM groups WHERE id = $1 AND group_type <> 'filter'`,
  student: `SELECT COALESCE(full_name, email) AS name FROM users WHERE id = $1 AND is_active`,
};

// Approves a request for a blocked site and opens it.
async function approve(requestId, { target, targetId, duration, userId }) {
  if (!Object.hasOwn(TARGETS, target) || !UUID.test(targetId)) throw fail(400, 'Choose who the site is opened for');
  const until = await endOf(duration);
  const { rows: [who] } = await query(NAMES[target], [targetId]);
  if (!who) throw fail(404, 'That class, group or person no longer exists');

  const { request, opened } = await withTransaction(async (client) => {
    const note = `Open for ${who.name}${until ? ` until ${schoolTime.formatDateTime(until)}` : ''}`;
    const { rows: [found] } = await client.query(
      `UPDATE unblock_requests SET status = 'approved', reviewed_by = $2, reviewed_at = NOW(), review_note = $3
       WHERE id = $1 AND kind = 'site' AND status = 'pending' RETURNING *`, [requestId, userId, note]);
    if (!found) throw fail(409, 'Someone already answered this request');
    const host = siteOf(found.domain);
    if (await mustStayBlocked(host)) {
      throw fail(403, 'This site is in a category schools must block by law (CIPA). If the category is wrong, correct it under Categories first.');
    }
    // Already open for them: keep the later end.
    const { rows: [row] } = await client.query(
      `INSERT INTO site_access (${TARGETS[target]}, host, expires_at, request_id, created_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (COALESCE(class_id, group_id, student_id), host) DO UPDATE SET
         expires_at = CASE WHEN site_access.expires_at IS NULL OR EXCLUDED.expires_at IS NULL THEN NULL
                           ELSE GREATEST(site_access.expires_at, EXCLUDED.expires_at) END,
         request_id = EXCLUDED.request_id, created_by = EXCLUDED.created_by, created_at = NOW()
       RETURNING *`, [targetId, host, until, requestId, userId]);
    return { request: found, opened: row };
  });
  await refresh(opened);
  return { ...request, granted: true };
}

async function list() {
  const { rows } = await query(
    `SELECT a.id, a.host, a.expires_at, a.created_at, b.full_name AS created_by_name,
            CASE WHEN a.class_id IS NOT NULL THEN 'class' WHEN a.group_id IS NOT NULL THEN 'group' ELSE 'person' END AS target,
            COALESCE(c.name, g.name, s.full_name, s.email) AS name
     FROM site_access a
     LEFT JOIN classes c ON c.id = a.class_id
     LEFT JOIN groups g  ON g.id = a.group_id
     LEFT JOIN users s   ON s.id = a.student_id
     LEFT JOIN users b   ON b.id = a.created_by
     WHERE (a.expires_at IS NULL OR a.expires_at > NOW()) AND c.is_active IS DISTINCT FROM false
     ORDER BY a.created_at DESC`);
  return rows;
}

async function close(id) {
  const { rows: [row] } = UUID.test(id) ? await query('DELETE FROM site_access WHERE id = $1 RETURNING *', [id]) : { rows: [] };
  if (!row) throw fail(404, 'That site is already closed');
  await refresh(row);
  return { ok: true };
}

const prune = () => query(`DELETE FROM site_access WHERE expires_at < NOW()`);

module.exports = { mustStayBlocked, openFor, approve, list, close, prune };
