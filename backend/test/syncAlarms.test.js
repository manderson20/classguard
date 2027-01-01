// Which syncs Zabbix hears about, and what it hears when one goes wrong.
const test = require('node:test');
const assert = require('node:assert/strict');
const HAS_DB = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };
const { configured } = require('../src/services/integrationConfig');
const { buildTemplate } = require('../src/services/zabbixSystemTemplate');

test('an integration counts when everything it needs is filled in', () => {
  const none = { google: false, mosyle: false, snipeit: false, zammad: false, infoseciq: false };
  assert.deepEqual(configured({}, {}), none);
  assert.deepEqual(configured({ mosyle_access_token: 'x', snipeit_url: 'x', zammad_url: 'x', google_superadmin_email: 'x' }, {}), none);
  assert.deepEqual(configured({
    google_service_account_json: 'x', mosyle_access_token: 'x', mosyle_email: 'x', mosyle_password: 'x', snipeit_url: 'x', snipeit_client_id: 'x',
    snipeit_client_secret: 'x', zammad_url: 'x', zammad_token: 'x', infoseciq_api_key: 'x',
  }, { SUPERADMIN_EMAIL: 'x' }), { google: true, mosyle: true, snipeit: true, zammad: true, infoseciq: true });
});

test('a failed sync is an error, a website list only a warning, and one failure gives one alarm', () => {
  const rule = buildTemplate().zabbix_export.templates[0].discovery_rules.find(r => r.key.includes('syncs'));
  const triggers = rule.item_prototypes.flatMap(i => i.trigger_prototypes || []);
  assert.deepEqual(triggers.map(t => t.priority), ['HIGH', 'HIGH', 'HIGH', 'WARNING']);
  for (const t of triggers) assert.ok(t.name.includes('{#WHERE}') && t.url.endsWith('{#PATH}') && !/[{](item|failed|where|name)[}]/.test(t.name + t.expression));
  assert.match(triggers[1].expression, /overdue\]\)=1 and min\(.*failed\],1h\)=0/);
  assert.deepEqual(rule.overrides.map(o => [o.filter.conditions[0].value, o.operations.length]), [['^people$', 2], ['^list$', 1]]);
});

test('Zabbix hears about each sync that is set up, and no longer once it is turned off', options, async () => {
  const { query } = require('../src/db');
  const { recordOutcome, syncOneRoster } = require('../src/services/rosterSync');
  const { collect, clearCache } = require('../src/services/systemMetrics');
  // Only what this test changes: other tests use this table at the same time.
  const MINE = '^(google_service|google_superadmin|infoseciq|last_google|last_infoseciq)';
  const { rows: before } = await query('SELECT key, value FROM settings WHERE key ~ $1', [MINE]);
  const set = (key, value) => query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', [key, value]);
  const read = async (id) => {
    clearCache();
    const row = (await collect()).syncs.find(s => s.id === id);
    return row && [row.failed, row.held, row.skipped, row.overdue];
  };
  let source;
  try {
    for (const key of ['google_service_account_json', 'google_superadmin_email', 'infoseciq_api_key']) await set(key, 'x');
    for (const key of ['last_google_sync', 'last_google_error', 'last_infoseciq_error']) await set(key, '');
    assert.equal(await read('google'), undefined); // never used
    await set('last_google_sync', new Date(Date.now() - 48 * 3600_000).toISOString());
    assert.deepEqual(await read('google'), [0, 0, 0, 1]);
    for (const [kind, want] of [[undefined, [1, 0, 0, 1]], ['held', [0, 1, 0, 1]], ['skipped', [0, 0, 1, 1]]]) {
      const err = await recordOutcome('google', async () => { throw Object.assign(new Error('no'), { kind }); });
      assert.equal(err.message, 'no');
      assert.deepEqual(await read('google'), want);
    }
    assert.equal(await recordOutcome('google', async () => {}), null);
    assert.deepEqual(await read('google'), [0, 0, 0, 1]);

    await recordOutcome('infoseciq', async () => { throw new Error('no'); });
    assert.deepEqual(await read('infoseciq'), [1, undefined, undefined, 0]);

    await set('google_service_account_json', '');
    await set('infoseciq_api_key', '');
    assert.equal(await read('google'), undefined);
    assert.equal(await read('google_devices'), undefined);
    assert.equal(await read('infoseciq'), undefined);

    ({ rows: [{ id: source }] } = await query(
      `INSERT INTO oneroster_sources (name, base_url, client_id, client_secret, is_active) VALUES ('test roster', 'http://127.0.0.1:1', 'x', 'x', true) RETURNING id`));
    await syncOneRoster(source);
    assert.deepEqual(await read(`oneroster-${source}`), [1, 0, 0, 0]);
    await query('UPDATE oneroster_sources SET is_active = false WHERE id = $1', [source]);
    assert.equal(await read(`oneroster-${source}`), undefined);
  } finally {
    if (source) await query('DELETE FROM oneroster_sources WHERE id = $1', [source]);
    await query('DELETE FROM settings WHERE key ~ $1', [MINE]);
    for (const r of before) await set(r.key, r.value);
    clearCache();
  }
});
