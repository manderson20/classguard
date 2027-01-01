/**
 * OneRoster 1.1 roster sync — compatible with Infinite Campus, PowerSchool,
 * Skyward, Aeries, and any other IMS-certified SIS.
 *
 * Auth: OAuth2 client credentials (the most common SIS implementation).
 * Infinite Campus: Settings → System Administration → Data Integrations → Campus API
 *   → OneRoster tab → create an API key pair (client_id + client_secret).
 *
 * Sync order: orgs (schools) → users → classes → enrollments, then school
 * memberships (services/schools.js)
 *
 * Matching strategy (avoids duplicating users):
 *   1. Match by oneroster_sourced_id (same source, same record)
 *   2. Match by email
 *   3. Create new user
 */

const { pool } = require('../db');
const redis = require('../redis');
const { dropMissingStudents } = require('./rosterSync');
const { rosterAddress, saveRecord, report } = require('./peopleSync');

// ---------------------------------------------------------------------------
// OAuth2 client credentials token fetch
// ---------------------------------------------------------------------------

const { explain } = require('./tlsCheck');
const TURN_OFF = 'turn off Check the certificate for this source under Roster Sync';

const tokenCache = new Map(); // sourceId → { token, expiresAt }

async function getToken(source) {
  const cached = tokenCache.get(source.id);
  if (cached && cached.expiresAt > Date.now() + 30_000) return cached.token;

  const body = new URLSearchParams({
    grant_type:    'client_credentials',
    client_id:     source.client_id,
    client_secret: source.client_secret,
  });

  const https  = require('https');
  const agent  = new https.Agent({ rejectUnauthorized: !!(source.verify_ssl) });
  const axios  = require('axios');

  // Infinite Campus token URL is typically /api/oneroster/v1p1/token or /as/token
  const tokenUrl = source.base_url.replace(/\/ims\/oneroster.*$/, '') + '/as/token.oauth2';

  const res = await axios.post(tokenUrl, body.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    httpsAgent: agent,
    timeout: 15_000,
  }).catch(err => { throw explain(err, TURN_OFF); });

  const token      = res.data.access_token;
  const expiresIn  = res.data.expires_in || 3600;
  tokenCache.set(source.id, { token, expiresAt: Date.now() + expiresIn * 1000 });
  return token;
}

// ---------------------------------------------------------------------------
// Paginated OneRoster GET with Link header support
// ---------------------------------------------------------------------------

async function orGet(source, path, params = {}) {
  const axios  = require('axios');
  const https  = require('https');
  const agent  = new https.Agent({ rejectUnauthorized: !!(source.verify_ssl) });
  const token  = await getToken(source);
  const base   = source.base_url.replace(/\/$/, '');
  const results = [];

  let url    = `${base}${path}`;
  let offset = 0;
  const limit = 1000;

  while (true) {
    const res = await axios.get(url, {
      headers:    { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      params:     { ...params, limit, offset },
      httpsAgent: agent,
      timeout:    30_000,
    }).catch(err => { throw explain(err, TURN_OFF); });

    // OneRoster wraps results in an object keyed by the resource name
    const data = res.data;
    // Try to find the array in the response (key varies: "users", "classes", etc.)
    const key  = Object.keys(data).find(k => Array.isArray(data[k]));
    if (!key) break;

    const items = data[key];
    results.push(...items);

    if (items.length < limit) break;
    offset += limit;
  }

  return results;
}

// ---------------------------------------------------------------------------
// Map OneRoster role to ClassGuard role
// ---------------------------------------------------------------------------
function mapRole(orRole) {
  const r = (orRole || '').toLowerCase();
  if (r === 'teacher' || r === 'aide') return 'teacher';
  if (r === 'administrator' || r === 'proctor') return 'admin';
  return 'student';
}

// ---------------------------------------------------------------------------
// Upsert a user from OneRoster data
// ---------------------------------------------------------------------------
async function upsertUser(orUser, sourcedIds, problems) {
  const address    = (orUser.email || orUser.username || '').toLowerCase();
  const sourcedId  = orUser.sourcedId;
  const role       = mapRole(orUser.role);
  const fullName   = [orUser.givenName, orUser.familyName].filter(Boolean).join(' ');
  const givenName  = orUser.givenName || null;
  const studentNum = orUser.identifier || orUser.localId || null;
  const grade      = orUser.grades?.[0] || null;

  if (!sourcedId) return null;

  return saveRecord(problems, address || sourcedId, async () => {
    const { email, problem } = await rosterAddress(sourcedId, address, sourcedIds);
    if (problem) problems.push(problem);
    if (!email) return null;
    const { rows } = await pool.query(
      `INSERT INTO users
         (google_id, email, full_name, given_name, role,
          oneroster_sourced_id, oneroster_username, student_number, grade_level,
          sync_source, is_active, last_synced_at)
       VALUES
         (NULL, $1, $2, $3, $4, $5, $6, $7, $8, 'oneroster', true, NOW())
       ON CONFLICT (email) DO UPDATE SET
         full_name            = COALESCE(EXCLUDED.full_name, users.full_name),
         given_name           = COALESCE(EXCLUDED.given_name, users.given_name),
         oneroster_sourced_id = COALESCE(EXCLUDED.oneroster_sourced_id, users.oneroster_sourced_id),
         student_number       = COALESCE(EXCLUDED.student_number, users.student_number),
         grade_level          = COALESCE(EXCLUDED.grade_level, users.grade_level),
         is_active            = true,
         last_synced_at       = NOW()
       RETURNING id`,
      [email, fullName || null, givenName, role,
       sourcedId, orUser.username || null, studentNum, grade]
    );
    return rows[0]?.id || null;
  });
}

// Marked as deleted, which OneRoster keeps in its answers for a while.
const isDeleted = u => (u.status || '').toLowerCase() === 'tobedeleted';

// Turns off the students OneRoster marks as deleted. Google decides about
// everyone with a Google account, and staff and students someone added to a
// class by hand stay. Like the Google sync, never a big part of the school.
async function turnOffDeleted(sourcedIds) {
  if (!sourcedIds.length) return { turnedOff: 0 };
  const THEIRS = `role = 'student' AND is_active AND oneroster_sourced_id IS NOT NULL
    AND (google_id IS NULL OR google_id LIKE 'local:%')`;
  const { rows: leavers } = await pool.query(
    `SELECT id FROM users u WHERE ${THEIRS} AND oneroster_sourced_id = ANY($1::text[])
       AND NOT EXISTS (SELECT 1 FROM class_members cm WHERE cm.student_id = u.id AND cm.sync_source IS DISTINCT FROM 'oneroster')`,
    [sourcedIds]
  );
  const { rows: [{ n }] } = await pool.query(`SELECT COUNT(*)::int AS n FROM users WHERE ${THEIRS}`);
  if (leavers.length > 20 && leavers.length > n * 0.05) {
    return { turnedOff: 0, held: `${leavers.length} of ${n} students are marked as deleted in OneRoster, so nobody was turned off.` };
  }
  for (const { id } of leavers) {
    await pool.query('UPDATE users SET is_active = false, updated_at = NOW() WHERE id = $1', [id]);
    await redis.del(`user:access:${id}`).catch(() => {});
  }
  return { turnedOff: leavers.length };
}

// ---------------------------------------------------------------------------
// Main sync function
// ---------------------------------------------------------------------------
async function syncOneRoster(sourceId, onProgress = () => {}) {
  const { rows } = await pool.query('SELECT * FROM oneroster_sources WHERE id = $1', [sourceId]);
  if (!rows.length) throw new Error('OneRoster source not found');
  const source = rows[0];

  onProgress(`Starting OneRoster sync from ${source.name}…`);

  // 0. Schools: OneRoster orgs of type 'school'. Name updates flow through;
  // OU prefixes an admin added on the Roster Sync page are left alone, and a
  // school an admin archived stays archived.
  onProgress('Fetching schools (orgs)…');
  // An API key without access to orgs must not stop the roster sync, which
  // never needed them before; schools keep what the last good sync set.
  const orOrgs = await orGet(source, '/orgs').catch((err) => {
    console.error('[oneroster] could not fetch schools (orgs):', err.message);
    onProgress(`Could not fetch schools (${err.message}); continuing without them`);
    return null;
  });
  const schoolMap = new Map(); // org sourcedId → schools.id
  for (const org of orOrgs || []) {
    if ((org.type || '').toLowerCase() !== 'school' || !org.sourcedId) continue;
    if (org.status && org.status !== 'active') continue;
    const orgName = org.name || org.sourcedId;
    // A school an admin already created (e.g. from the Google OU
    // suggestions) with the same name is adopted rather than duplicated.
    let { rows: [sr] } = await pool.query(
      `UPDATE schools SET oneroster_sourced_id = $2, updated_at = NOW()
       WHERE lower(name) = lower($1) AND is_active AND oneroster_sourced_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM schools WHERE oneroster_sourced_id = $2)
       RETURNING id, is_active`,
      [orgName, org.sourcedId]
    );
    if (!sr) {
      ({ rows: [sr] } = await pool.query(
        `INSERT INTO schools (name, oneroster_sourced_id)
         VALUES ($1, $2)
         ON CONFLICT (oneroster_sourced_id) DO UPDATE SET
           name = EXCLUDED.name, updated_at = NOW()
         RETURNING id, is_active`,
        [orgName, org.sourcedId]
      ).catch((err) => {
        // Another active school has this name but a different OneRoster id.
        console.error(`[oneroster] school "${orgName}" skipped:`, err.message);
        return { rows: [] };
      }));
    }
    if (sr?.is_active) schoolMap.set(org.sourcedId, sr.id);
  }
  onProgress(`Found ${schoolMap.size} schools`);

  // 1. Fetch all users (staff + students)
  onProgress('Fetching users…');
  const orUsers = await orGet(source, '/users', {
    filter: source.school_year ? `status='active'` : undefined,
  });
  onProgress(`Found ${orUsers.length} users`);

  const userMap = new Map(); // sourcedId → ClassGuard user id
  const sourcedIds = new Set(orUsers.map(u => u.sourcedId));
  const problems = [];
  let usersUpserted = 0;
  const gone = [];
  for (const u of orUsers) {
    if (isDeleted(u)) { gone.push(u.sourcedId); continue; }
    const uid = await upsertUser(u, sourcedIds, problems);
    if (uid) { userMap.set(u.sourcedId, uid); usersUpserted++; }
  }
  const { turnedOff, held } = await turnOffDeleted(gone);
  if (held) problems.push(held);
  onProgress(`Upserted ${usersUpserted} users, turned off ${turnedOff}`);

  // Each user's schools from their orgs — replaces this sync's previous
  // 'oneroster' memberships for these users; 'ou' and 'manual' ones, and those
  // from other OneRoster sources, stay.
  for (const u of orOrgs ? orUsers : []) {
    const uid = userMap.get(u.sourcedId);
    if (!uid) continue;
    const schoolIds = [...new Set((u.orgs || []).map(o => schoolMap.get(o.sourcedId)).filter(Boolean))];
    await pool.query(
      `DELETE FROM user_schools
       WHERE user_id = $1 AND source = 'oneroster'
         AND (oneroster_source_id = $2 OR oneroster_source_id IS NULL)`,
      [uid, sourceId]
    );
    if (schoolIds.length) {
      await pool.query(
        `INSERT INTO user_schools (user_id, school_id, source, oneroster_source_id)
         SELECT $1, unnest($2::uuid[]), 'oneroster', $3::uuid ON CONFLICT DO NOTHING`,
        [uid, schoolIds, sourceId]
      );
    }
  }

  // 2. Fetch all classes (sections in IC terminology)
  onProgress('Fetching classes/sections…');
  const orClasses = await orGet(source, '/classes');
  onProgress(`Found ${orClasses.length} classes`);

  const classMap   = new Map(); // sourcedId → ClassGuard class id
  let classesSynced = 0;

  for (const oc of orClasses) {
    // Skip inactive
    if (oc.status && oc.status !== 'active') continue;

    // Build a meaningful name: course title + section
    const name = [oc.title, oc.classCode].filter(Boolean).join(' — ');

    const { rows: cr } = await pool.query(
      `INSERT INTO classes
         (name, oneroster_sourced_id, course_code, period, school_year, sync_source, is_active)
       VALUES ($1, $2, $3, $4, $5, 'oneroster', true)
       ON CONFLICT (oneroster_sourced_id) DO UPDATE SET
         name = EXCLUDED.name,
         course_code = EXCLUDED.course_code,
         period = EXCLUDED.period,
         is_active = true
       RETURNING id`,
      [name, oc.sourcedId, oc.classCode || null,
       oc.periods?.[0]?.period || null, source.school_year || null]
    );
    const classId = cr[0]?.id;
    if (!classId) continue;
    // The class's school, unless an admin pinned a different one.
    const classSchoolId = schoolMap.get(oc.school?.sourcedId);
    if (classSchoolId) {
      await pool.query(
        `UPDATE classes SET school_id = $1, school_source = 'oneroster'
         WHERE id = $2 AND school_source IS DISTINCT FROM 'manual'`,
        [classSchoolId, classId]
      );
    } else if (orOrgs) {
      // No longer placed by OneRoster: recompute() below derives it instead.
      await pool.query(
        `UPDATE classes SET school_id = NULL, school_source = NULL
         WHERE id = $1 AND school_source = 'oneroster'`,
        [classId]
      );
    }
    classMap.set(oc.sourcedId, classId);
    classesSynced++;
  }
  onProgress(`Upserted ${classesSynced} classes`);

  // 3. Fetch enrollments (the roster linkage: user → class + role)
  onProgress('Fetching enrollments…');
  const enrollments = await orGet(source, '/enrollments', {
    filter: source.school_year ? `status='active'` : undefined,
  });
  onProgress(`Found ${enrollments.length} enrollments`);

  let enrollCount = 0;
  const enrolled = new Map(); // class id → the students OneRoster has in it
  for (const e of enrollments) {
    if (e.status && e.status !== 'active') continue;

    const classId  = classMap.get(e.class?.sourcedId);
    const userId   = userMap.get(e.user?.sourcedId);
    const role     = mapRole(e.role);

    if (!classId || !userId) continue;

    if (role === 'teacher') {
      // Set teacher_id on the class (first teacher wins)
      await pool.query(
        'UPDATE classes SET teacher_id = $1 WHERE id = $2 AND teacher_id IS NULL',
        [userId, classId]
      );
    } else if (role === 'student') {
      await pool.query(
        `INSERT INTO class_members (class_id, student_id, sync_source)
         VALUES ($1, $2, 'oneroster')
         ON CONFLICT (class_id, student_id) DO UPDATE SET sync_source = 'oneroster'`,
        [classId, userId]
      );
      enrolled.set(classId, [...(enrolled.get(classId) || []), userId]);
      enrollCount++;
    }
  }
  // A class without any students in the answer is left as it is: more likely a
  // gap in the data than everyone leaving.
  for (const [classId, studentIds] of enrolled) await dropMissingStudents(classId, 'oneroster', studentIds);
  onProgress(`Enrolled ${enrollCount} students`);

  // 4. Deactivate classes from this source that no longer appear in the SIS
  const activeSourcIds = orClasses
    .filter(c => !c.status || c.status === 'active')
    .map(c => c.sourcedId);

  if (activeSourcIds.length > 0) {
    await pool.query(
      `UPDATE classes SET is_active = false
       WHERE sync_source = 'oneroster'
         AND oneroster_sourced_id IS NOT NULL
         AND oneroster_sourced_id <> ALL($1::text[])`,
      [activeSourcIds]
    );
  }

  // 5. Rebuild OU-based memberships and derive schools for classes OneRoster
  // didn't place.
  await require('./schools').recompute()
    .catch(err => console.error('[oneroster] schools recompute failed:', err.message));

  // 6. Update sync status
  const problem = await report(problems);
  await pool.query(
    'UPDATE oneroster_sources SET last_sync = NOW(), last_error = $2, last_error_kind = $3 WHERE id = $1',
    [sourceId, problem, problem && 'skipped']
  );

  const summary = { usersUpserted, classesSynced, enrollCount };
  onProgress(`OneRoster sync complete: ${JSON.stringify(summary)}`);
  return summary;
}

// ---------------------------------------------------------------------------
// Test connection — just fetches /orgs (cheap and always available)
// ---------------------------------------------------------------------------
async function testConnection(source) {
  const orgs = await orGet(source, '/orgs');
  return { ok: true, orgs: orgs.slice(0, 5).map(o => ({ name: o.name, type: o.type })) };
}

module.exports = { syncOneRoster, testConnection };
