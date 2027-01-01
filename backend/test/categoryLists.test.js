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
