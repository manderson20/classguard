// How long browsing history is kept. Needs the migrated test database.
process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';
const HAS_DB = !!process.env.DATABASE_URL;
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('school days in a time', () => {
  const { schoolDays } = require('../src/services/historyRetention');
  assert.deepEqual([90, 180, 365, 730, 1095].map(schoolDays), [65, 129, 180, 360, 540]);
});

test('the database no longer deletes history by itself', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const { rows } = await query(`SELECT 1 FROM timescaledb_information.jobs WHERE proc_name = 'policy_retention' AND hypertable_name IN ('dns_logs', 'browser_history')`);
  assert.equal(rows.length, 0);
});

test('history older than the choice is deleted, and filtering reports stay', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const retention = require('../src/services/historyRetention');
  const tag = `hist${Date.now().toString(36)}`;
  const { rows: before } = await query(`SELECT key, value FROM settings WHERE key LIKE 'history_%'`);
  const setting = (key, value) => query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, value]);
  // Years ago, so that nothing another test makes is deleted.
  for (const days of [1200, 1000]) {
    await query(`INSERT INTO dns_logs (domain, action, queried_at) VALUES ($1, 'allowed', NOW() - make_interval(days => $2))`, [tag, days]);
    await query('INSERT INTO browser_history (url, visited_at) VALUES ($1, NOW() - make_interval(days => $2))', [tag, days]);
  }
  const reports = async () => (await query('SELECT COUNT(*)::int AS n FROM filtering_reports')).rows[0].n;
  const reportsBefore = await reports();
  const left = async () => {
    const { rows: [r] } = await query(`SELECT (SELECT COUNT(*) FROM dns_logs WHERE domain = $1)::int AS dns,
      (SELECT COUNT(*) FROM browser_history WHERE url = $1)::int AS pages`, [tag]);
    return [r.dns, r.pages];
  };
  try {
    await query(`DELETE FROM settings WHERE key = 'history_keep_days'`);
    assert.equal((await retention.get()).keep_days, 90, 'without a choice it is 90 days, as before');

    await setting('history_keep_days', '1095');
    await setting('history_cleanup_from', new Date(Date.now() + 86_400_000).toISOString());
    await retention.prune();
    assert.deepEqual(await left(), [2, 2], 'nothing before the date');

    await setting('history_cleanup_from', new Date(Date.now() - 5 * 86_400_000).toISOString());
    for (const value of ['0', '1', 'nonsense']) {
      await setting('history_keep_days', value);
      await retention.prune();
      assert.deepEqual(await left(), [2, 2], `${value} deletes nothing`);
    }
    await setting('history_keep_days', '1095');
    assert.equal(await retention.overdue(), true);
    await retention.prune();
    assert.deepEqual(await left(), [1, 1]);
    assert.equal(await retention.overdue(), false);
    assert.equal(await reports(), reportsBefore);
    const space = await retention.measure();
    assert.ok(space.now_bytes > 0 && Array.isArray(space.servers));
  } finally {
    await query('DELETE FROM dns_logs WHERE domain = $1', [tag]);
    await query('DELETE FROM browser_history WHERE url = $1', [tag]);
    await query(`DELETE FROM settings WHERE key LIKE 'history_%'`);
    for (const s of before) await setting(s.key, s.value);
  }
});
