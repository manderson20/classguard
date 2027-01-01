// Old screenshots and chat files go, open alerts stay. Needs the migrated test
// database.
const fs = require('fs');
const os = require('os');
const path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-'));
process.env.CHAT_FILES_DIR = dir;
process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';
const HAS_DB = !!process.env.DATABASE_URL;
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('old screenshots and chat files are deleted, open alerts are not', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const retention = require('../src/services/evidenceRetention');
  const tag = `keep${Date.now().toString(36)}`;
  const { rows: before } = await query(`SELECT key, value FROM settings WHERE key LIKE 'evidence_%'`);
  const setting = (key, value) => query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, value]);
  const user = async (name, role) => (await query(
    'INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id', [`${name}-${tag}@s.example`, name, role])).rows[0].id;
  const student = await user('student', 'student'), teacher = await user('teacher', 'teacher');
  const shot = (name, days, status, risk = null) => query(
    `INSERT INTO screenshots (student_id, url, trigger, file_path, file_size, status, risk_score, created_at)
     VALUES ($1, 'https://example.org/', 'policy_block', $2, 1, $3, $4, NOW() - make_interval(days => $5))`, [student, `${tag}/${name}`, status, risk, days]);
  await shot('old', 400, 'new'); await shot('old-done', 400, 'resolved', 90); await shot('old-dismissed', 400, 'dismissed', 90);
  await shot('old-alert', 400, 'new', 90); await shot('old-review', 400, 'in_review'); await shot('recent', 300, 'new');

  const { rows: [thread] } = await query(`INSERT INTO chat_threads (type, created_by) VALUES ('direct', $1) RETURNING id`, [teacher]);
  const file = (name, days) => {
    fs.mkdirSync(path.join(dir, tag), { recursive: true });
    const full = path.join(dir, tag, name), at = Date.now() / 1000 - days * 86400;
    fs.writeFileSync(full, 'x'); fs.utimesSync(full, at, at);
  };
  const message = async (name, days, body) => {
    file(name, days);
    return (await query(
      `INSERT INTO chat_messages (thread_id, sender_id, body, attachment_path, attachment_name, attachment_mime, attachment_size, created_at)
       VALUES ($1, $2, $3, $4, $4, 'text/plain', 1, NOW() - make_interval(days => $5)) RETURNING id`, [thread.id, teacher, body, `${tag}/${name}`, days])).rows[0].id;
  };
  const silent = await message('old.txt', 400, null), worded = await message('worded.txt', 400, 'See this'), recent = await message('recent.txt', 300, null);
  file('left-behind.txt', 400);
  const shots = async () => (await query('SELECT file_path FROM screenshots WHERE student_id = $1 ORDER BY 1', [student])).rows.map(r => path.basename(r.file_path));
  const files = () => fs.readdirSync(path.join(dir, tag)).sort();

  try {
    await setting('evidence_keep_days', '365');
    await setting('evidence_cleanup_from', new Date(Date.now() + 86_400_000).toISOString());
    await retention.prune();
    await retention.removeChatFiles();
    assert.equal((await shots()).length, 6, 'nothing before the date');
    assert.equal(files().length, 4);

    await query(`DELETE FROM settings WHERE key = 'evidence_cleanup_from'`);
    await retention.prune();
    assert.equal((await shots()).length, 6, 'a lost date means waiting again');
    assert.ok(Date.parse((await retention.get()).cleanup_from) > Date.now() + 6 * 86_400_000);

    await setting('evidence_cleanup_from', new Date(Date.now() - 1000).toISOString());
    await setting('evidence_keep_days', '0');
    await retention.prune();
    assert.equal((await shots()).length, 6, 'forever keeps everything');
    await setting('evidence_keep_days', '1');
    await retention.prune();
    assert.equal((await shots()).length, 6, 'a value that is no choice deletes nothing');

    await setting('evidence_keep_days', '365');
    await retention.prune();
    assert.deepEqual(await shots(), ['old-alert', 'old-review', 'recent']);
    const { rows: gone } = await query('SELECT file_path FROM screenshot_deletions WHERE file_path LIKE $1', [`${tag}/%`]);
    assert.equal(gone.length, 3, 'every server is told to remove the pictures');
    assert.deepEqual(files(), ['recent.txt']);
    const body = async (id) => (await query('SELECT body, attachment_path, attachment_name FROM chat_messages WHERE id = $1', [id])).rows[0];
    assert.deepEqual(await body(silent), { body: retention.DELETED, attachment_path: null, attachment_name: null });
    assert.equal((await body(worded)).body, 'See this');
    assert.equal((await body(recent)).attachment_path, `${tag}/recent.txt`);
  } finally {
    await query('DELETE FROM chat_threads WHERE id = $1', [thread.id]);
    await query('DELETE FROM screenshots WHERE student_id = $1', [student]);
    await query('DELETE FROM screenshot_deletions WHERE file_path LIKE $1', [`${tag}/%`]);
    await query('DELETE FROM users WHERE id = ANY($1)', [[student, teacher]]);
    await query(`DELETE FROM settings WHERE key LIKE 'evidence_%'`);
    for (const s of before) await setting(s.key, s.value);
  }
});
