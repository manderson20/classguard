// A website list that can't be downloaded says so, and is tried again.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http   = require('node:http');

test('a failed list keeps its error until a download works', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const { query } = require('../src/db');
  const { syncAll } = require('../src/services/categoryImport');
  const slug = `test_list_${Date.now()}`, site = `${slug.replaceAll('_', '-')}.example.test`;
  let status = 410, body = '';
  const server = http.createServer((req, res) => { res.statusCode = status; res.end(body); }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const read = async () => (await query('SELECT * FROM category_sources WHERE slug = $1', [slug])).rows[0];
  try {
    await query(`INSERT INTO category_sources (slug, name, url, format, default_category_slug) VALUES ($1, $1, $2, 'plain_list', 'phishing')`,
      [slug, `http://127.0.0.1:${server.address().port}/list.txt`]);
    await syncAll({ slug });
    let row = await read();
    assert.match(row.last_error, /410/);
    assert.ok(row.last_failed_at && !row.last_synced_at);

    status = 200; // answers, but with nothing in it
    await syncAll({ slug });
    assert.match((await read()).last_error, /no websites/);

    body = `# a comment\n${site}\n`;
    await syncAll({ slug });
    row = await read();
    assert.equal(row.last_error, null);
    assert.equal(row.domain_count, 1);
    assert.ok(row.last_synced_at);
    await assert.rejects(syncAll({ slug: 'no-such-list' }), /not found/);
  } finally {
    server.close();
    await query('DELETE FROM domain_categories WHERE source = $1', [slug]);
    await query('DELETE FROM category_sources WHERE slug = $1', [slug]);
  }
});

test('a blocklist keeps its error too, and Zabbix hears about both kinds', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const { query } = require('../src/db');
  const { syncSource, removeSource } = require('../src/services/blocklistSync');
  const { collect, clearCache } = require('../src/services/systemMetrics');
  const name = `test-list-${Date.now()}`, slug = name.replaceAll('-', '_');
  let status = 410;
  const server = http.createServer((req, res) => { res.statusCode = status; res.end('blocked.example.test\n'); }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/list.txt`;
  const { rows: [{ id }] } = await query(
    `INSERT INTO blocklist_sources (name, url, format, category, is_active) VALUES ($1, $2, 'plain', 'other', true) RETURNING id`, [name, url]);
  await query(`INSERT INTO category_sources (slug, name, url, format, default_category_slug, last_error) VALUES ($1, $1, $2, 'plain_list', 'phishing', 'HTTP 410')`, [slug, url]);
  const failed = async () => {
    clearCache();
    const { syncs } = await collect();
    return [`blocklist-${id}`, `category-${slug}`].map(k => syncs.find(s => s.id === k).failed);
  };
  const error = async () => (await query('SELECT last_error FROM blocklist_sources WHERE id = $1', [id])).rows[0].last_error;
  try {
    await assert.rejects(syncSource(id));
    assert.match(await error(), /410/);
    assert.deepEqual(await failed(), [1, 1]);
    status = 200;
    await syncSource(id);
    await query('UPDATE category_sources SET last_error = NULL WHERE slug = $1', [slug]);
    assert.equal(await error(), null);
    assert.deepEqual(await failed(), [0, 0]);
  } finally {
    server.close();
    await query('DELETE FROM blocklist_sources WHERE id = $1', [id]);
    await query('DELETE FROM category_sources WHERE slug = $1', [slug]);
    await removeSource(id);
    clearCache();
  }
});
