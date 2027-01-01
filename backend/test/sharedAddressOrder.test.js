process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { withVrrpPriority, generateKeepalived } = require('../src/services/keepalived');

const node = (node_id, ha_role, failover_priority) => ({ node_id, ha_role, failover_priority });

test('the primary comes first whatever its number, the others by theirs', () => {
  const ranked = withVrrpPriority([node('a', 'standby', 250), node('b', 'primary', 10), node('c', 'standby', 90), node('d', 'standby', 90)]);
  assert.deepEqual(ranked.map(n => n.node_id), ['b', 'a', 'c', 'd']);
  assert.equal(new Set(ranked.map(n => n.vrrp_priority)).size, 4);
});

test('a server with a failed check ranks below every healthy one', () => {
  for (const count of [2, 3, 10, 40]) {
    const p = withVrrpPriority(Array.from({ length: count }, (_, i) => node(`n${i}`, i ? 'standby' : 'primary', 255 - i * 5)))
      .map(n => n.vrrp_priority);
    assert.ok(p[0] - 60 < p.at(-1), `${count} servers`);
    assert.ok(p.at(-1) >= 1 && p[0] <= 255);
  }
});

test('the primary takes the address back, unless nothing can tell that it was replaced', () => {
  const live = (cfg) => generateKeepalived(cfg, { node_id: 'a', vrrp_priority: 200 }).split('\n').map(l => l.split('#')[0]).join('\n');
  const normal = live({});
  assert.match(normal, /priority {2}200/);
  assert.match(normal, /health\/shared-address/);
  assert.match(normal, /init_fail/);
  assert.doesNotMatch(normal, /nopreempt/);
  assert.match(live({ track_classguard_api: false }), /nopreempt/);
});
