// The totals ClassGuard gives to Zabbix, and the template that reads them.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const { SECTIONS, LISTS, NOT_MONITORED, collect, clearCache } = require('../src/services/systemMetrics');
const { buildTemplate, templateYaml, wallDashboard, TEMPLATE } = require('../src/services/zabbixSystemTemplate');
const { PERMISSION_CATALOG } = require('../src/services/permissionCatalog');
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

const template = buildTemplate().zabbix_export.templates[0];
const keys = new Set(template.items.map(i => i.key));

test('every feature is either monitored or listed as not worth monitoring', () => {
  const monitored = SECTIONS.flatMap(s => s.areas);
  const covered = [...monitored, ...Object.keys(NOT_MONITORED)];
  const areas = PERMISSION_CATALOG.map(p => p.key);
  assert.deepEqual(areas.filter(a => !covered.includes(a)), [],
    'new feature: add a total to SECTIONS in systemMetrics.js, or add its area to NOT_MONITORED with the reason');
  assert.deepEqual(covered.filter(a => !areas.includes(a)), [], 'these areas no longer exist');
  assert.deepEqual(covered.filter((a, i) => covered.indexOf(a) !== i), [], 'listed twice');
});

test('the template in the repository is up to date', () => {
  const file = path.join(__dirname, '../../infrastructure/zabbix/templates/classguard_system_by_http.yaml');
  assert.ok(fs.readFileSync(file, 'utf8') === templateYaml(), 'run `npm run zabbix-template` in backend/ and commit the result');
});

test('ids and keys are unique, and the dashboard only uses items that exist', () => {
  const ids = [];
  const used = [];
  JSON.stringify(template, (k, v) => {
    if (k === 'uuid') ids.push(v);
    if (v?.type === 'ITEM') used.push(v.value.key);
    return v;
  });
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(keys.size, template.items.length);
  assert.deepEqual(used.filter(k => !keys.has(k)), []);
  for (const id of ids) assert.match(id, /^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/);
});

test('the wall dashboard only uses items that exist, on the host it is given', () => {
  const keys = new Set(buildTemplate().zabbix_export.templates[0].items.map(i => i.key));
  for (const [used, servers, pages] of [[true, 2, 5], [false, 1, 4], [true, 10, 6], [false, 5, 5]]) {
    const [dashboard] = wallDashboard('My host', { dhcp: used, radius: used, servers }).zabbix_export.dashboards;
    assert.equal(dashboard.pages.length, pages);
    assert.ok(!JSON.stringify(dashboard).includes(TEMPLATE));
    // Zabbix finds these by visible name, so the host name may match nothing.
    for (const { value } of dashboard.pages.flatMap(p => p.widgets).flatMap(w => w.fields).filter(f => f.name.includes('.hosts.'))) assert.equal(value, '*');
    assert.equal(JSON.stringify(dashboard).includes('DHCP'), used);
    assert.equal(JSON.stringify(dashboard).includes('radius'), used);
    const references = dashboard.pages.flatMap(p => p.widgets).flatMap(w => w.fields).filter(f => f.name === 'reference').map(f => f.value);
    assert.equal(new Set(references).size, references.length);
    for (const r of references) assert.match(r, /^[A-Z]{5}$/);
    for (const { widgets } of dashboard.pages) {
      for (const { value } of widgets.flatMap(w => w.fields).filter(f => f.type === 'ITEM')) {
        assert.ok(keys.has(value.key), value.key);
        assert.equal(value.host, 'My host');
      }
      // Each tile has its own place.
      const cells = widgets.flatMap(w => Array.from({ length: w.width * w.height }, (_, i) => `${+w.x + (i % w.width)},${+w.y + Math.floor(i / w.width)}`));
      assert.equal(new Set(cells).size, cells.length);
      assert.equal(cells.length, 72 * 15);
    }
  }
});

test('a download fills in the address and never holds a token', () => {
  const macros = buildTemplate({ url: 'https://filter.example.org' }).zabbix_export.templates[0].macros;
  assert.equal(macros.find(m => m.macro === '{$CLASSGUARD.URL}').value, 'https://filter.example.org');
  const token = macros.find(m => m.macro === '{$CLASSGUARD.TOKEN}');
  assert.equal(token.type, 'SECRET_TEXT');
  assert.equal('value' in token, false);
});

// ---------------------------------------------------------------------------
const tag = `sysmetrics${Date.now()}`;
let server, base, pool, userId, oldToken;

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  ({ rows: [{ id: userId }] } = await pool.query(
    `INSERT INTO users (email, full_name, role) VALUES ($1, $2, 'student') RETURNING id`, [`${tag}@example.test`, `${tag} Student`]));
  await pool.query(
    `INSERT INTO dns_logs (domain, action, user_id, queried_at)
     VALUES ($1, 'blocked', $2, NOW()), ($1, 'blocked', $2, NOW() - INTERVAL '1 hour'), ($1, 'dry_run_blocked', $2, NOW()), ($1, 'allowed', $2, NOW())`,
    [`${tag}.example.test`, userId]);
  oldToken = (await pool.query(`SELECT value FROM settings WHERE key = 'zabbix_metrics_token'`)).rows[0]?.value;
  await pool.query(`INSERT INTO settings (key, value) VALUES ('zabbix_metrics_token', $1) ON CONFLICT (key) DO UPDATE SET value = $1`, [tag]);
  const app = require('express')();
  app.set('trust proxy', 1);
  app.use('/metrics', require('../src/routes/metrics'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/metrics`;
});

after(async () => {
  if (!HAS_DB) return;
  server.close();
  await pool.query(`DELETE FROM dns_logs WHERE user_id = $1`, [userId]);
  await pool.query('DELETE FROM users WHERE id = $1', [userId]);
  if (oldToken) await pool.query(`UPDATE settings SET value = $1 WHERE key = 'zabbix_metrics_token'`, [oldToken]);
  else await pool.query(`DELETE FROM settings WHERE key = 'zabbix_metrics_token'`);
});

test('every total can be read, and is in the template', options, async () => {
  clearCache();
  const m = await collect();
  assert.equal(m.sections_failed, 0);
  const declared = new Set(SECTIONS.flatMap(s => Object.keys(s.metrics)));
  const extra = Object.keys(m).filter(k => !declared.has(k) && !(k in LISTS) && !['version', 'uptime', 'sections_failed'].includes(k));
  assert.deepEqual(extra, []);
  for (const k of declared) if (k in m) assert.equal(typeof m[k], 'number', k);
  for (const [list, def] of Object.entries(LISTS)) {
    for (const row of m[list]) assert.deepEqual(Object.keys(row).filter(k => !['id', 'name', ...(def.fields || [])].includes(k) && !(k in def.metrics)), []);
  }
  assert.ok(m.dns_queries_5m >= 3 && m.dns_blocked_5m >= 1 && m.dns_would_block_5m >= 1);
  assert.ok(m.dns_blocked_24h >= 2 && m.dns_blocked_sites_24h >= 1 && m.dns_would_block_sites_24h >= 1);
  assert.ok(m.syncs.some(x => x.id === 'category-ut1' && x.overdue === 0));
  assert.equal(m.servers.length, m.servers_total);
  assert.equal(m.passive_mode_would_block, m.passive_mode_on ? m.dns_would_block_24h : -1);
});

test('a screen hears that a server is offline, instead of its last number', options, async () => {
  const old = JSON.stringify({ os_cpu_load_pct: 41.6 });
  await pool.query(
    `INSERT INTO nodes (node_id, hostname, ip, last_seen) VALUES
       ($1 || '-off', $1 || '-off', '192.0.2.1', NOW() - INTERVAL '2 minutes'), ($1 || '-on', $1 || '-on', '192.0.2.2', NOW())`, [tag]);
  await pool.query(`INSERT INTO node_metrics_history (node_id, metrics) VALUES ($1 || '-off', $2), ($1 || '-on', $2)`, [tag, old]);
  try {
    clearCache();
    const m = await collect();
    const [off, on] = ['off', 'on'].map(k => m.servers.find(s => s.id === `${tag}-${k}`));
    assert.deepEqual([off.online, off.cpu_now, off.memory_now], [0, -1, -1]);
    assert.deepEqual([on.online, on.cpu_now, on.memory_now], [1, 42, -2]);
    assert.equal(m.servers_status, m.servers.filter(s => !s.online).length * 1000 + m.servers.length);
  } finally {
    await pool.query(`DELETE FROM node_metrics_history WHERE node_id LIKE $1 || '-%'`, [tag]);
    await pool.query(`DELETE FROM nodes WHERE node_id LIKE $1 || '-%'`, [tag]);
    clearCache();
  }
});

test('needs the token, and gives no names or visited sites', options, async () => {
  const outside = { 'x-forwarded-for': '203.0.113.9' };
  assert.equal((await fetch(`${base}/system`, { headers: outside })).status, 401);
  assert.equal((await fetch(`${base}/system`, { headers: { ...outside, 'x-metrics-token': 'wrong' } })).status, 401);
  const { get } = require('../src/services/zabbixStatus');
  assert.ok(get().refused_at && !get().read_at);
  const res = await fetch(`${base}/system`, { headers: { ...outside, 'x-metrics-token': tag } });
  assert.equal(res.status, 200);
  assert.ok(!(await res.text()).includes(tag));
  // Noted once the whole answer is sent, which can be just after it arrives here.
  for (let i = 0; i < 40 && !get().read_at; i++) await new Promise(done => setTimeout(done, 50));
  assert.ok(get().read_at);
});
