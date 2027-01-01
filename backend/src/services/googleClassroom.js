/**
 * Google Classroom roster sync.
 *
 * What it syncs:
 *   1. All active Classroom courses → ClassGuard classes (creates or updates)
 *   2. Course teachers → ClassGuard users (role=teacher)
 *   3. Course students → ClassGuard users (role=student), enrolled in the class
 *
 * Requirements:
 *   - Google service account with domain-wide delegation
 *   - Scopes: classroom.courses.readonly, classroom.rosters.readonly,
 *             classroom.profile.emails, admin.directory.user.readonly
 *     (the one under Integrations > Google Workspace > Device & Directory Sync)
 *
 * Matching strategy:
 *   - Users matched by google_id first, then email (services/peopleSync.js).
 *   - New users are upserted with google_id from Classroom profile data.
 *   - Existing manually-created users are linked via email match.
 */

const { pool } = require('../db');
const { getServiceAccountAuth } = require('./google');
const { dropMissingStudents } = require('./rosterSync');
const { googleAddress, saveRecord, report } = require('./peopleSync');

async function getAuth() {
  return getServiceAccountAuth([
    'https://www.googleapis.com/auth/classroom.courses.readonly',
    'https://www.googleapis.com/auth/classroom.rosters.readonly',
    'https://www.googleapis.com/auth/classroom.profile.emails',
    'https://www.googleapis.com/auth/admin.directory.user.readonly',
  ]);
}

// ---------------------------------------------------------------------------
// Upsert a user from Classroom profile data, return ClassGuard user id. What
// went wrong with them goes in problems.
// ---------------------------------------------------------------------------
async function upsertUser(profile, role, problems) {
  const address  = profile.emailAddress?.toLowerCase();
  const googleId = profile.id;
  const name     = profile.name?.fullName || address;
  const given    = profile.name?.givenName || null;
  const photo    = profile.photoUrl || null;

  if (!address) return null;

  return saveRecord(problems, address, async () => {
    const { email, problem } = await googleAddress(googleId, address);
    if (problem) problems.push(problem);
    const { rows } = await pool.query(
      `INSERT INTO users (google_id, email, full_name, given_name, photo_url, role, sync_source, last_synced_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'google', NOW())
       ON CONFLICT (email) DO UPDATE SET
         google_id      = COALESCE(EXCLUDED.google_id, users.google_id),
         full_name      = COALESCE(EXCLUDED.full_name, users.full_name),
         given_name     = COALESCE(EXCLUDED.given_name, users.given_name),
         photo_url      = COALESCE(EXCLUDED.photo_url, users.photo_url),
         sync_source    = CASE WHEN users.sync_source = 'manual' THEN 'google' ELSE users.sync_source END,
         last_synced_at = NOW()
       RETURNING id`,
      [googleId, email, name, given, photo, role]
    );
    return rows[0]?.id || null;
  });
}

// ---------------------------------------------------------------------------
// Paginate a Classroom API list call
// ---------------------------------------------------------------------------
async function pageAll(fn, key) {
  const items    = [];
  let   pageToken;
  do {
    const res = await fn(pageToken);
    items.push(...(res.data[key] || []));
    pageToken = res.data.nextPageToken;
  } while (pageToken);
  return items;
}

// ---------------------------------------------------------------------------
// Main sync function
// ---------------------------------------------------------------------------
async function syncClassroom(actorId, onProgress = () => {}) {
  const { google } = require('googleapis');
  const auth       = await getAuth();
  const classroom  = google.classroom({ version: 'v1', auth });

  onProgress('Fetching Classroom courses…');
  const courses = await pageAll(
    pt => classroom.courses.list({ courseStates: ['ACTIVE'], pageSize: 100, pageToken: pt }),
    'courses'
  );
  onProgress(`Found ${courses.length} active courses`);

  const problems = [];
  const summary = { classesSynced: 0, studentsSynced: 0, teachersSynced: 0 };
  for (const course of courses) {
    const done = await syncCourse(classroom, course, problems);
    summary.classesSynced++;
    summary.studentsSynced += done.students;
    summary.teachersSynced += done.teachers;
    onProgress(`Synced class: ${course.name} (${done.students} students)`);
  }

  // Save last sync timestamp
  await pool.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ('last_classroom_sync', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [new Date().toISOString()]
  );

  onProgress(`Classroom sync complete: ${JSON.stringify(summary)}`);
  const problem = await report(problems);
  if (problem) throw Object.assign(new Error(problem), { kind: 'skipped' }); // shown on the Roster Sync page
  return summary;
}

// One course with its teachers and students. Archiving a class here doesn't stop
// it: classes.archived_at is ClassGuard's own. What went wrong with someone goes
// in problems.
async function syncCourse(classroom, course, problems) {
  const courseId   = course.id;
  const courseName = course.name;
  const section    = course.section || null;

  // Upsert the ClassGuard class record
  const { rows: classRows } = await pool.query(
    `INSERT INTO classes (name, google_classroom_id, period, sync_source, is_active)
     VALUES ($1, $2, $3, 'google_classroom', true)
     ON CONFLICT (google_classroom_id) DO UPDATE SET
       name = EXCLUDED.name,
       period = EXCLUDED.period,
       is_active = true
     RETURNING id`,
    [courseName, courseId, section]
  );
  const classId = classRows[0]?.id;
  // Track in classroom_course_map
  await pool.query(
    `INSERT INTO classroom_course_map (classroom_course_id, class_id, course_name, last_sync)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (classroom_course_id) DO UPDATE SET
       class_id = EXCLUDED.class_id, course_name = EXCLUDED.course_name, last_sync = NOW()`,
    [courseId, classId, courseName]
  );

  // Sync teachers
  const teachers = await pageAll(
    pt => classroom.courses.teachers.list({ courseId, pageSize: 100, pageToken: pt }),
    'teachers'
  ).catch(() => []);

  let teacherCount = 0;
  for (const t of teachers) {
    const uid = await upsertUser(t.profile, 'teacher', problems);
    if (uid) {
      // Set as class teacher (first teacher wins if multiple)
      await pool.query(
        `UPDATE classes SET teacher_id = $1 WHERE id = $2 AND teacher_id IS NULL`,
        [uid, classId]
      );
      teacherCount++;
    }
  }

  // Sync students
  const students = await pageAll(
    pt => classroom.courses.students.list({ courseId, pageSize: 100, pageToken: pt }),
    'students'
  ).catch(() => null);

  const enrolled = [];
  for (const s of students || []) {
    const uid = await upsertUser(s.profile, 'student', problems);
    if (uid) {
      await pool.query(
        `INSERT INTO class_members (class_id, student_id, sync_source)
         VALUES ($1, $2, 'google_classroom')
         ON CONFLICT (class_id, student_id) DO UPDATE SET sync_source = 'google_classroom'`,
        [classId, uid]
      );
      enrolled.push(uid);
    }
  }
  if (students) await dropMissingStudents(classId, 'google_classroom', enrolled);

  return { classId, students: enrolled.length, teachers: teacherCount };
}

// Without the service account from Integrations > Google Workspace there is nothing to ask.
async function client() {
  const auth = await getAuth().catch((err) => {
    throw Object.assign(new Error(`Google Classroom isn't connected to ClassGuard yet, so ask your administrator (${err.message})`), { status: 503, expose: true });
  });
  return require('googleapis').google.classroom({ version: 'v1', auth });
}

// The active courses someone teaches, and the class each already is here.
async function coursesOf(email) {
  const classroom = await client();
  const courses = await pageAll(
    pt => classroom.courses.list({ teacherId: email, courseStates: ['ACTIVE'], pageSize: 100, pageToken: pt }), 'courses');
  const { rows } = await pool.query(
    'SELECT id, google_classroom_id FROM classes WHERE google_classroom_id = ANY($1)', [courses.map(c => c.id)]);
  const here = new Map(rows.map(r => [r.google_classroom_id, r.id]));
  return courses.map(c => ({ ...c, class_id: here.get(c.id) || null }));
}

// Only courses this person teaches. They teach the class here too.
async function importCourses(user, courseIds) {
  const classroom = await client();
  const courses = (await coursesOf(user.email)).filter(c => courseIds.includes(c.id));
  const imported = [];
  const problems = [];
  for (const course of courses) {
    const { classId, students } = await syncCourse(classroom, course, problems);
    await pool.query(
      `INSERT INTO class_teachers (class_id, user_id, added_by)
       SELECT id, $2, $2 FROM classes WHERE id = $1 AND teacher_id IS DISTINCT FROM $2 ON CONFLICT DO NOTHING`,
      [classId, user.userId]);
    imported.push({ id: classId, name: course.name, students });
  }
  await report(problems); // for an administrator, in the audit log
  return imported;
}

// Nightly, where nobody syncs every course: only the ones teachers imported.
async function syncImported() {
  const { rows } = await pool.query(
    "SELECT google_classroom_id AS id FROM classes WHERE google_classroom_id IS NOT NULL AND sync_source = 'google_classroom'");
  if (!rows.length) return;
  const classroom = await client();
  const problems = [];
  for (const { id } of rows) {
    const { data } = await classroom.courses.get({ id }).catch((err) => {
      if (Number(err.code) === 404) return { data: {} }; // deleted in Google Classroom
      throw err;
    });
    if (data.courseState === 'ACTIVE') await syncCourse(classroom, data, problems);
  }
  const problem = await report(problems);
  if (problem) throw Object.assign(new Error(problem), { kind: 'skipped' }); // shown on the Roster Sync page
}

module.exports = { syncClassroom, coursesOf, importCourses, syncImported };
