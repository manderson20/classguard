process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeepalived } = require('../src/services/keepalived');
const { parseKeepalivedConf, hidePassword, describeNode, findAlerts } = require('../src/services/vipStatus');

const CFG = {
  vip_address: '10.0.0.9', vip_prefix_len: 24, vip_interface: 'ens18', vrrp_instance_name: 'APPS',
  vrrp_virtual_router_id: 51, vrrp_advert_int: 1, vrrp_auth_password: 'pa55word',
};
const settings = (over = {}, node = {}) =>
  hidePassword(parseKeepalivedConf(generateKeepalived({ ...CFG, ...over }, node)), 'cluster-secret');
const report = (over = {}) => ({ reported: true, age_seconds: 20, holds: false, running: true, settings: settings(), ...over });
const describe = (name, rep, age = 9999) => describeNode({ node_id: name, hostname: name }, rep, settings(), age);

test('reads the settings out of a generated config', () => {
  assert.deepEqual(parseKeepalivedConf(generateKeepalived(CFG, { node_id: 'a', failover_priority: 150 })), {
    address: '10.0.0.9/24', interface: 'ens18', instance: 'APPS', router_id: '51', interval: '1', password: 'pa55word',
  });
});

test('the password is never in what a server sends', () => {
  assert.ok(!JSON.stringify(settings()).includes('pa55word'));
});

test('priority differs per server on purpose, so it is not a mismatch', () => {
  const rep = report({ settings: settings({}, { node_id: 'b', failover_priority: 90 }) });
  assert.equal(describe('b', rep).settings, 'match');
});

test('names what differs, and gives a fresh change time to arrive', () => {
  const rep = report({ settings: settings({ vrrp_auth_password: 'old', vrrp_virtual_router_id: 52 }) });
  const n = describe('b', rep);
  assert.equal(n.settings, 'differ');
  assert.deepEqual(n.differences, ['virtual router ID', 'password']);
  assert.equal(describe('b', rep, 30).settings, 'updating');
  assert.deepEqual(findAlerts([describe('a', report({ holds: true })), describe('b', rep, 30)]), []);
});

test('one holder among many servers raises nothing', () => {
  const nodes = Array.from({ length: 6 }, (_, i) => describe(`s${i}`, report({ holds: i === 3 })));
  assert.deepEqual(findAlerts(nodes), []);
});

test('several holders and no holder are critical', () => {
  const [two] = findAlerts(['a', 'b', 'c'].map(x => describe(x, report({ holds: x !== 'c' }))));
  assert.equal(two.level, 'critical');
  assert.match(two.message, /^a and b hold/);
  assert.equal(findAlerts([describe('a', report()), describe('b', report())])[0].level, 'critical');
});

test('no holder is only a warning while a server could not be checked', () => {
  for (const rep of [{ problem: 'unreachable' }, { reported: false }, report({ age_seconds: 600, holds: true })]) {
    const [alert] = findAlerts([describe('a', report()), describe('b', rep)]);
    assert.equal(alert.level, 'warning');
    assert.match(alert.message, /Couldn't check b/);
  }
});

test('warns when keepalived is stopped', () => {
  const alerts = findAlerts([describe('a', report({ holds: true })), describe('b', report({ running: false }))]);
  assert.match(alerts[0].message, /isn't running on b/);
});
