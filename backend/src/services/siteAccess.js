// Blocked sites opened for a class, a group, one person, everyone on a policy or
// the whole district, by approving an unblock request. The Chrome extension gets
// them in the allow list of the person's policy, and DNS opens them for the device
// that person is signed in on. DNS also opens the ones for the district, and for
// the policy it filters with, for devices where nobody is signed in.
// Like an override code they don't open anything during a Focus lesson, the
// Penalty Box or a lockdown test, and can't open categories schools must block.
const { query, withTransaction } = require('../db');
const { ouWithin } = require('./ouMatch');
const policyLevels = require('./policyLevels');
const redis = require('../redis');
const events = require('../events');
const schoolTime = require('./schoolTime');
const { siteOf } = require('./pictureExceptions');
const { personIn, classIn } = require('./places');

const TARGETS = { class: 'class_id', group: 'group_id', student: 'student_id', policy: 'policy_id' };
// These reach far beyond the person who asked, so they also need Policies (Edit).
const isWide = target => target === 'policy' || target === 'district';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const HOURS = { '1h': 1, '4h': 4, '7d': 7 * 24 };

const WIDE_NEEDS = 'You need the "Policies" permission (Edit) to open or close a site for a policy or the whole district';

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
// policyIds: the policies the person is on.
async function openFor(userId, policyIds = []) {
  const { rows } = await query(
    `SELECT host, CASE WHEN bool_or(expires_at IS NULL) THEN NULL ELSE MAX(expires_at) END AS until
     FROM site_access a
     WHERE (expires_at IS NULL OR expires_at > NOW())
       AND (a.student_id = $1 OR a.policy_id = ANY($2) OR a.district
         OR a.group_id IN (SELECT group_id FROM group_members WHERE user_id = $1)
         OR a.class_id IN (SELECT c.id FROM class_members cm JOIN classes c ON c.id = cm.class_id
                           WHERE cm.student_id = $1 AND c.is_active))
     GROUP BY host ORDER BY host`, [userId, policyIds]);
  return rows;
}

// The same for devices where nobody is signed in: only the policy and the district.
const openForPolicy = policyId => openFor(null, policyId ? [policyId] : []);

const stillOpen = (list, now = new Date()) => (list || []).filter(s => !s.until || new Date(s.until) > now).map(s => s.host);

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
async function refresh(row) {
  // Required here because policyResolver.js needs openFor().
  const { invalidatePolicy, invalidateAllPolicies } = require('./policyResolver');
  if (row.policy_id || row.district) {
    await invalidateAllPolicies();
    return;
  }
  const { rows } = await query(
    `SELECT student_id AS id FROM class_members WHERE class_id = $1
     UNION SELECT user_id FROM group_members WHERE group_id = $2
     UNION SELECT $3::uuid WHERE $3::uuid IS NOT NULL`, [row.class_id, row.group_id, row.student_id]);
  for (const { id } of rows) {
    await invalidatePolicy(id);
    events.emit('policy:updated', { studentId: id });
  }
}

// The policy each student is on, at school and elsewhere. Same order as
// resolvePolicy(): their own, their group's, their OU's, then the default. With
// policies that inherit, they are on all of them.
const onPolicy = async () => (await policyLevels.isOn() ? policyLevels.EVERYONE : CLOSEST_POLICY);
const CLOSEST_POLICY = `
  SELECT u.id AS student_id, l.location AS place, COALESCE(
    (SELECT pa.policy_id FROM policy_assignments pa
     WHERE pa.target_type = 'student' AND pa.target_id = u.id AND pa.location IN (l.location, 'any')
     ORDER BY (pa.location = l.location) DESC, pa.priority DESC LIMIT 1),
    (SELECT pa.policy_id FROM policy_assignments pa JOIN group_members gm ON gm.group_id = pa.target_id
     WHERE pa.target_type = 'group' AND gm.user_id = u.id AND pa.location IN (l.location, 'any')
     ORDER BY (pa.location = l.location) DESC, pa.priority DESC LIMIT 1),
    (SELECT pa.policy_id FROM policy_assignments pa
     WHERE pa.target_type = 'ou' AND ${ouWithin('u.google_ou', 'pa.target_ou')} AND pa.location IN (l.location, 'any')
     ORDER BY LENGTH(pa.target_ou) DESC, (pa.location = l.location) DESC LIMIT 1),
    (SELECT p.id FROM policies p JOIN settings st ON st.key = 'default_policy_id' AND st.value = p.id::text)
  ) AS policy_id
  FROM users u CROSS JOIN (VALUES ('on_campus'), ('off_campus')) AS l(location)
  WHERE u.role = 'student' AND u.is_active`;

// Every policy, the ones of the person or class that asked first.
async function policiesFor(requestId) {
  if (!UUID.test(requestId)) throw fail(404, 'Request not found');
  const { rows } = await query(
    `WITH on_policy AS (${await onPolicy()}),
          asked AS (SELECT cm.student_id FROM unblock_requests r JOIN class_members cm ON cm.class_id = r.class_id
                      AND (r.for_student_id IS NULL OR cm.student_id = r.for_student_id) WHERE r.id = $1
                    UNION SELECT COALESCE(r.for_student_id, r.student_id) FROM unblock_requests r WHERE r.id = $1 AND r.class_id IS NULL)
     SELECT p.id, p.name, p.is_network_policy AS network, COUNT(DISTINCT o.student_id)::int AS students,
            COALESCE(bool_or(o.student_id IN (SELECT student_id FROM asked)), false) AS suggested
     FROM policies p LEFT JOIN on_policy o ON o.policy_id = p.id WHERE NOT p.for_staff
     GROUP BY p.id ORDER BY suggested DESC, p.name`, [requestId]);
  return rows;
}

// How many students a choice reaches.
async function reach({ target, ids }) {
  const sql = {
    class:    'SELECT COUNT(DISTINCT student_id)::int AS students FROM class_members WHERE class_id = ANY($1::uuid[])',
    group:    'SELECT COUNT(DISTINCT user_id)::int AS students FROM group_members WHERE group_id = ANY($1::uuid[])',
    student:  'SELECT COUNT(*)::int AS students FROM users WHERE id = ANY($1::uuid[])',
    policy:   `SELECT COUNT(DISTINCT student_id)::int AS students FROM (${await onPolicy()}) o WHERE policy_id = ANY($1::uuid[])`,
    district: `SELECT COUNT(*)::int AS students FROM users WHERE role = 'student' AND is_active`,
  };
  if (!Object.hasOwn(sql, target)) throw fail(400, 'Choose who the site is opened for');
  return (await query(sql[target], target === 'district' ? [] : [checkIds(ids)])).rows[0];
}

function checkIds(ids) {
  const list = [...new Set([ids].flat())];
  if (!list.length || list.length > 100 || !list.every(id => UUID.test(id))) throw fail(400, 'Choose who the site is opened for');
  return list;
}

const NAMES = {
  class:   `SELECT name FROM classes WHERE id = $1 AND is_active`,
  group:   `SELECT name FROM groups WHERE id = $1 AND group_type <> 'filter'`,
  student: `SELECT COALESCE(full_name, email) AS name FROM users WHERE id = $1 AND is_active`,
  policy:  `SELECT name FROM policies WHERE id = $1`,
};

// Already open for them: keeps the later end.
async function openSite(db, { target, id, host, until, requestId = null, userId, why }) {
  const { rows: [row] } = await db.query(
    `INSERT INTO site_access (${TARGETS[target] || 'student_id'}, district, host, expires_at, request_id, created_by, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (COALESCE(class_id, group_id, student_id, policy_id, '00000000-0000-0000-0000-000000000000'), host) DO UPDATE SET
       expires_at = CASE WHEN site_access.expires_at IS NULL OR EXCLUDED.expires_at IS NULL THEN NULL
                         ELSE GREATEST(site_access.expires_at, EXCLUDED.expires_at) END,
       request_id = EXCLUDED.request_id, created_by = EXCLUDED.created_by, created_at = NOW(), reason = EXCLUDED.reason
     RETURNING *`, [id, target === 'district', host, until, requestId, userId, why]);
  return row;
}

// A student used a code from staff. Returns false for anyone else, whose Chrome
// gets no policy. DNS opens the site by address for them (routes/overrideCodes.js).
async function openWithCode(studentId, { host, until, userId, requestId }) {
  const { rowCount } = await query(`SELECT 1 FROM users WHERE id = $1 AND role = 'student' AND is_active IS NOT FALSE`, [studentId]);
  if (!rowCount) return false;
  await refresh(await openSite({ query }, { target: 'student', id: studentId, host, until, requestId, userId, why: 'Opened with an override code' }));
  return true;
}

// Approves a request for a blocked site and opens it. Several policies can be
// chosen at once. reason is for the record, and required for a wide choice.
async function approve(requestId, { target, targetIds, duration, reason, message = null, userId }) {
  const ids = target === 'district' ? [null] : checkIds(targetIds);
  if (target !== 'district' && !Object.hasOwn(TARGETS, target)) throw fail(400, 'Choose who the site is opened for');
  if (target !== 'policy' && ids.length > 1) throw fail(400, 'Choose one class, group or person');
  const why = String(reason || '').trim().slice(0, 500) || null;
  if (isWide(target) && !why) throw fail(400, 'Say why, so others can see it later');
  const until = await endOf(duration);
  const names = [];
  for (const id of ids) {
    const { rows: [who] } = target === 'district' ? { rows: [{ name: 'the whole district' }] } : await query(NAMES[target], [id]);
    if (!who) throw fail(404, 'That class, group, policy or person no longer exists');
    names.push(who.name);
  }

  const { request, opened, host } = await withTransaction(async (client) => {
    const note = `Open for ${names.join(', ')}${until ? ` until ${schoolTime.formatDateTime(until)}` : ''}${why ? `. Why: ${why}` : ''}`;
    const { rows: [found] } = await client.query(
      `UPDATE unblock_requests SET status = 'approved', reviewed_by = $2, reviewed_at = NOW(), review_note = $3, answer_message = $4
       WHERE id = $1 AND kind = 'site' AND status = 'pending' RETURNING *`, [requestId, userId, note, message]);
    if (!found) throw fail(409, 'Someone already answered this request');
    const host = siteOf(found.domain);
    if (await mustStayBlocked(host)) {
      throw fail(403, 'This site is in a category schools must block by law (CIPA). If the category is wrong, correct it under Categories first.');
    }
    const rows = [];
    for (const id of ids) rows.push(await openSite(client, { target, id, host, until, requestId, userId, why }));
    return { request: found, opened: rows, host };
  });
  if (isWide(target)) await refresh(opened[0]);
  else for (const row of opened) await refresh(row);
  await require('./liveClass').addApproved(request, host).catch(err => console.error('[site-access]', err.message));
  return { ...request, granted: true };
}

// SQL: opened for a class or a student in these places (services/places.js).
const openedIn = (places, values) => `(CASE WHEN a.class_id IS NOT NULL THEN ${classIn(places, 'a.class_id', values)}
  WHEN a.student_id IS NOT NULL THEN ${personIn(places, 'a.student_id', values)} ELSE false END)`;

async function list(places = null) {
  const values = [];
  const reach = places ? `AND ${openedIn(places, values)}` : '';
  const { rows } = await query(
    `SELECT a.id, a.host, a.expires_at, a.created_at, a.reason, b.full_name AS created_by_name,
            CASE WHEN a.class_id IS NOT NULL THEN 'class' WHEN a.group_id IS NOT NULL THEN 'group'
                 WHEN a.policy_id IS NOT NULL THEN 'policy' WHEN a.district THEN 'district' ELSE 'person' END AS target,
            COALESCE(c.name, g.name, p.name, s.full_name, s.email) AS name
     FROM site_access a
     LEFT JOIN classes c ON c.id = a.class_id
     LEFT JOIN groups g  ON g.id = a.group_id
     LEFT JOIN policies p ON p.id = a.policy_id
     LEFT JOIN users s   ON s.id = a.student_id
     LEFT JOIN users b   ON b.id = a.created_by
     WHERE (a.expires_at IS NULL OR a.expires_at > NOW()) AND c.is_active IS DISTINCT FROM false ${reach}
     ORDER BY a.created_at DESC`, values);
  return rows;
}

// mayWide: may this person change what a policy or the district can open?
// within: only what was opened in these places.
async function close(id, { mayWide = false, within = null } = {}) {
  const values = [id];
  const reach = within ? `AND ${openedIn(within, values)}` : '';
  const { rows: [found] } = UUID.test(id) ? await query(`SELECT a.policy_id, a.district FROM site_access a WHERE a.id = $1 ${reach}`, values) : { rows: [] };
  if (!found) throw fail(404, 'That site is already closed');
  if ((found.policy_id || found.district) && !mayWide) throw fail(403, WIDE_NEEDS);
  const { rows: [row] } = await query('DELETE FROM site_access WHERE id = $1 RETURNING *', [id]);
  if (!row) throw fail(404, 'That site is already closed');
  // A code also opened it in DNS for the device's address.
  if (row.student_id) {
    for await (const keys of redis.scanStream({ match: `classguard:override:*:${row.host}`, count: 500 })) {
      for (const key of keys) if (await redis.get(key) === row.student_id) await redis.del(key);
    }
  }
  await refresh(row);
  return { ok: true };
}

const prune = () => query(`DELETE FROM site_access WHERE expires_at < NOW()`);

module.exports = {
  CLOSEST_POLICY, endOf,
  mustStayBlocked, openFor, openForPolicy, stillOpen, approve, openWithCode, list, close, prune,
  policiesFor, reach, isWide, WIDE_NEEDS,
};
