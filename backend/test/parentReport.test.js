// Which safety events a parent report lists. Needs the migrated test database.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { query, pool } = require('../src/db');
const { getSafetyEvents, generateParentReport } = require('../src/services/parentReport');
after(async () => { await pool.end().catch(() => {}); require('../src/redis').disconnect(); });

test('lists serious events without an AI service, and not what staff dismissed', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const tag = `r${Date.now().toString(36)}`;
  const { rows: [{ id }] } = await query(`INSERT INTO users (email, full_name, role) VALUES ($1, 'Test Student', 'student') RETURNING id`, [`${tag}@example.org`]);
  try {
    const add = async (category, score, extra = {}) => (await query(
      `INSERT INTO screenshots (student_id, url, trigger, file_path, risk_category, risk_score, status, ai_flagged)
       VALUES ($1, 'https://x.example/', 'content_violation', 'x', $2, $3, $4, $5) RETURNING id`,
      [id, category, score, extra.status || 'new', extra.ai ?? null])).rows[0].id;
    await add('self_harm', 100);
    await add('violence', 100, { status: 'dismissed' });
    await add('profanity', 50);
    await add('weapons', 20, { ai: true });
    const suspected = await add('adult', 80);
    await query(`INSERT INTO site_reviews (host, status, screenshot_id) VALUES ($1, 'review', $2)`, [`${tag}.example`, suspected]);
    const range = [new Date(Date.now() - 3600_000), new Date(Date.now() + 3600_000)];
    const events = await getSafetyEvents(id, ...range);
    assert.deepEqual(events.map(e => e.risk_category).sort(), ['self_harm', 'weapons']);
    const pdf = await generateParentReport(id, { from: range[0], to: range[1] });
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
  } finally {
    await query('DELETE FROM site_reviews WHERE host = $1', [`${tag}.example`]);
    await query('DELETE FROM users WHERE id = $1', [id]);
  }
});
