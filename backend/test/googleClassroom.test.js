// The Google Classroom sync against a stand-in Google and the real database.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };
process.env.DB_WATCHDOG = 'off';

const tag = `gc${Date.now()}`;
const person = name => ({ profile: { id: `${tag}-${name}`, emailAddress: `${name}.${tag}@Example.test`, name: { fullName: name } } });
// What Google answers, one item per page.
let courses, teachers, students;
const page = (key, items, token) => {
  const at = Number(token || 0);
  return { data: { [key]: items.slice(at, at + 1), nextPageToken: at + 1 < items.length ? String(at + 1) : undefined } };
};
let pool, syncClassroom, importCourses, syncImported, lastSync;

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  require('../src/services/google').getServiceAccountAuth = async () => ({});
  require('googleapis').google.classroom = () => ({ courses: {
    list: async ({ pageToken, teacherId }) => page('courses', courses.filter(c => !teacherId || teachers[c.id].some(t => t.profile.emailAddress.toLowerCase() === teacherId)), pageToken),
    get: async ({ id }) => ({ data: courses.find(c => c.id === id) || {} }),
    teachers: { list: async ({ courseId, pageToken }) => page('teachers', teachers[courseId], pageToken) },
    students: { list: async ({ courseId, pageToken }) => {
      if (!students[courseId]) throw new Error('Google is down');
      return page('students', students[courseId], pageToken);
    } },
  } });
  ({ syncClassroom, importCourses, syncImported } = require('../src/services/googleClassroom'));
  ({ rows: [lastSync] } = await pool.query(`SELECT value FROM settings WHERE key = 'last_classroom_sync'`));
});

after(async () => {
  if (!HAS_DB) return;
  await pool.query('DELETE FROM classroom_course_map WHERE classroom_course_id LIKE $1', [`${tag}%`]);
  await pool.query('DELETE FROM classes WHERE google_classroom_id LIKE $1', [`${tag}%`]);
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%.${tag}@example.test`]);
  if (lastSync) await pool.query(`UPDATE settings SET value = $1 WHERE key = 'last_classroom_sync'`, [lastSync.value]);
  else await pool.query(`DELETE FROM settings WHERE key = 'last_classroom_sync'`);
  await pool.end();
});

// { class name: [period, teacher, ...students] }
async function saved() {
  const { rows } = await pool.query(
    `SELECT c.name, c.period, t.full_name AS teacher,
            ARRAY(SELECT u.full_name FROM class_members m JOIN users u ON u.id = m.student_id WHERE m.class_id = c.id ORDER BY 1) AS students
     FROM classes c LEFT JOIN users t ON t.id = c.teacher_id WHERE c.google_classroom_id LIKE $1 ORDER BY c.google_classroom_id`, [`${tag}%`]);
  return Object.fromEntries(rows.map(r => [r.name, [r.period, r.teacher, ...r.students]]));
}

test('courses become classes, and a second sync updates them', options, async () => {
  const [a, b] = [`${tag}-a`, `${tag}-b`];
  courses  = [{ id: a, name: 'Science', section: '1' }, { id: b, name: 'Art' }];
  teachers = { [a]: [person('Theo')], [b]: [person('Theo'), person('Tina')] };
  students = { [a]: [person('Ann'), person('Ben')], [b]: [person('Ben')] };
  assert.deepEqual(await syncClassroom(null), { classesSynced: 2, studentsSynced: 3, teachersSynced: 3 });
  assert.deepEqual(await saved(), { Science: ['1', 'Theo', 'Ann', 'Ben'], Art: [null, 'Theo', 'Ben'] });

  // A rename, a student who left, one who joined, and one added by hand.
  const { rows: [hand] } = await pool.query(
    `INSERT INTO users (email, full_name, role) VALUES ($1, 'Hand', 'student') RETURNING id`, [`hand.${tag}@example.test`]);
  await pool.query('INSERT INTO class_members (class_id, student_id) SELECT id, $2 FROM classes WHERE google_classroom_id = $1', [a, hand.id]);
  courses[0] = { id: a, name: 'Science 7', section: '2' };
  students = { [a]: [person('Ann'), person('Cat')] }; // no answer for Art
  await syncClassroom(null);
  assert.deepEqual(await saved(), { 'Science 7': ['2', 'Theo', 'Ann', 'Cat', 'Hand'], Art: [null, 'Theo', 'Ben'] });
});

test('a teacher imports their own courses, and someone who can\'t be saved doesn\'t stop the rest', options, async () => {
  const [c, d] = [`${tag}-c`, `${tag}-d`];
  courses  = [{ id: c, name: 'Chemistry', section: '3', courseState: 'ACTIVE' }, { id: d, name: 'Drama', section: '4', courseState: 'ACTIVE' }];
  const broken = { profile: { ...person('Bad').profile, name: { fullName: 'x'.repeat(400) } } };
  teachers = { [c]: [person('Tina')], [d]: [person('Theo')] };
  students = { [c]: [broken, person('Ann')], [d]: [person('Ben')] };
  const email = `tina.${tag}@example.test`;
  const { rows: [tina] } = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
  const imported = await importCourses({ userId: tina.id, email }, [c, d]);
  assert.deepEqual(imported.map(i => [i.name, i.students]), [['Chemistry', 1]], 'never a course someone else teaches');
  assert.deepEqual((await saved()).Chemistry, ['3', 'Tina', 'Ann']);

  students[c].push(person('Cat'));
  await assert.rejects(syncImported(), { kind: 'skipped', message: /1 record needs a look/ });
  assert.deepEqual((await saved()).Chemistry, ['3', 'Tina', 'Ann', 'Cat'], 'the rest is up to date');
});

test('the migration keeps every class when several share an id', options, async () => {
  const sql = fs.readFileSync(path.join(__dirname, '../src/db/migrations/214_classroom_id_unique.sql'), 'utf8');
  const client = await pool.connect();
  try {
    // A temporary table comes before the real one of the same name.
    await client.query(`CREATE TEMP TABLE classes (id INT, google_classroom_id VARCHAR(255), created_at TIMESTAMPTZ);
      INSERT INTO classes VALUES (1, 'x', '2026-02-01'), (2, 'x', '2026-01-01'), (3, 'x', NULL), (4, 'y', NULL), (5, 'y', NULL), (6, '', NULL), (7, '', NULL), (8, NULL, NULL), (9, 'z', NULL)`);
    await client.query(sql);
    const { rows } = await client.query('SELECT id, google_classroom_id AS g FROM classes ORDER BY id');
    assert.deepEqual(rows.map(r => r.g), [null, 'x', null, 'y', null, null, null, null, 'z']);
    await assert.rejects(client.query(`INSERT INTO classes VALUES (10, 'x')`), { code: '23505' });
  } finally {
    await client.query('DROP TABLE IF EXISTS pg_temp.classes');
    client.release();
  }
});
