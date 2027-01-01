// With the Zabbix template on several hosts, one of them raises the alarms.
const test = require('node:test');
const assert = require('node:assert/strict');
const options = { skip: !process.env.DATABASE_URL && 'needs DATABASE_URL' };
const { rank, isCopy, list, answer } = require('../src/services/zabbixHosts');
const { buildTemplate } = require('../src/services/zabbixSystemTemplate');

test('the host for the shared address goes first, and one named after a server last', () => {
  const servers = ['cg-1', 'cg-10', null];
  assert.deepEqual(['ClassGuard - VIP', 'ClassGuard', 'ClassGuard - cg-1', 'ClassGuard - CG-10', 'ClassGuard - cg-100', 'viper'].map(h => rank(h, servers)), [2, 1, 0, 0, 1, 1]);
});

test('only "no answer" ignores which host was chosen, and an open alarm never depends on it', () => {
  const t = buildTemplate().zabbix_export.templates[0];
  const triggers = [...t.items.flatMap(i => i.triggers || []), ...t.discovery_rules.flatMap(r => r.item_prototypes).flatMap(i => i.trigger_prototypes || [])];
  assert.ok(triggers.length > 20);
  const always = triggers.filter(x => !x.expression.includes('[copy]'));
  assert.equal(always.length, 1);
  assert.match(always[0].name, /no answer for 5 minutes/);
  for (const x of triggers.filter(y => y.expression.includes('[copy]'))) {
    assert.equal(x.recovery_mode, 'RECOVERY_EXPRESSION');
    assert.ok(x.recovery_expression.startsWith('not (') && !x.recovery_expression.includes('[copy]'));
  }
  assert.ok(t.items[0].headers.some(h => h.value === '{HOST.HOST}'));
});

test('a host without alarms gets the same totals under another name', () => {
  const totals = { dns: 1, servers: [{ id: 'a', cpu: 5 }] };
  assert.deepEqual(answer(totals, 1, ['servers', 'syncs']), { dns: 1, copy: 1, servers: [{ id: 'a', cpu: 5, copy: ' (copy)' }] });
  assert.equal(answer(totals, 0, ['servers']).servers[0].copy, '');
  assert.equal(totals.servers[0].copy, undefined);
});

test('one host for each Zabbix server raises the alarms, and another takes over when it is gone', options, async () => {
  const { query } = require('../src/db');
  const [A, B] = ['192.0.2.10', '192.0.2.11'];
  const ago = (host, column, minutes) => query(`UPDATE zabbix_hosts SET ${column} = NOW() - make_interval(mins => $1) WHERE source = $2 AND host = $3`, [minutes, A, host]);
  const ask = async () => [await isCopy(A, 'cg-vip'), await isCopy(A, 'cg one'), await isCopy(`::ffff:${A}`, 'cg two')];
  try {
    assert.equal(await isCopy(A, 'cg one'), 0, 'the only one');
    assert.equal(await isCopy(A, 'cg two'), 1);
    assert.deepEqual(await ask(), [0, 1, 1]);
    assert.equal(await isCopy(B, 'cg two'), 0, 'another Zabbix server');
    for (const [ip, host] of [[A, undefined], [A, ''], ['127.0.0.1', 'cg two']]) assert.equal(await isCopy(ip, host), 0, 'in doubt');
    assert.deepEqual((await list()).filter(l => l.source === A), [{ source: A, alarms: 'cg-vip', others: ['cg one', 'cg two'] }]);

    await ago('cg-vip', 'seen_at', 14);
    for (const h of ['cg one', 'cg two']) for (const c of ['first_seen', 'asking_since']) await ago(h, c, h === 'cg one' ? 60 : 59);
    assert.equal(await isCopy(A, 'cg one'), 1, 'not gone yet');
    await ago('cg-vip', 'seen_at', 16);
    assert.deepEqual([await isCopy(A, 'cg one'), await isCopy(A, 'cg two')], [0, 1]);
    assert.deepEqual(await ask(), [0, 1, 1], 'back again');

    for (const h of ['cg-vip', 'cg one', 'cg two']) { await ago(h, 'first_seen', 600); await ago(h, 'seen_at', 120); }
    assert.equal(await isCopy(A, 'cg one'), 1, 'ClassGuard was down, the chosen host gets time to ask');
    await ago('cg one', 'asking_since', 16);
    assert.equal(await isCopy(A, 'cg one'), 0);
  } finally {
    await query('DELETE FROM zabbix_hosts WHERE source = ANY($1)', [[A, B]]);
  }
});
