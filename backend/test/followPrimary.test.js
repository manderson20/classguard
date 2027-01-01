// Which server a standby may follow after a takeover.
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { decide, canContinue, connectionTo } = require('../src/services/followPrimary');

const me = { cluster: 'school', timeline: 1, source: '10.0.0.1', streaming: false };
const old = { node_id: 'one', host: '10.0.0.1', in_recovery: false, cluster: 'school', timeline: 1 };
const taken = { node_id: 'two', host: '10.0.0.2', in_recovery: false, cluster: 'school', timeline: 2 };
const state = (...args) => decide(...args).state;

test('follows the one server that took over', () => {
  assert.equal(decide(me, [null, taken]).primary, taken);
  assert.equal(state(me, [null, taken]), 'follow');
  assert.equal(state({ ...me, streaming: true }, [{ ...old, replaced: true }, taken]), 'follow', 'the old primary is back and knows it was replaced');
});

test('follows nobody while two say they are the primary', () => {
  assert.deepEqual(decide(me, [taken, old]), { state: 'two_primaries', names: ['one', 'two'] });
  assert.equal(state(me, [taken, { ...taken, node_id: 'three', host: '10.0.0.3' }]), 'two_primaries');
});

test('stays when nobody took over', () => {
  assert.equal(state({ ...me, streaming: true }, [old]), 'ok');
  assert.equal(state(me, [old]), 'stopped');
  assert.equal(state(me, [null, null]), 'waiting');
  assert.equal(state(me, [{ node_id: 'two', in_recovery: true }]), 'waiting');
  assert.equal(state(me, [{ ...taken, cluster: 'another school' }]), 'waiting');
  assert.equal(state(me, [{ ...taken, timeline: 1 }]), 'waiting', 'no later takeover');
  assert.equal(state(me, [{ ...taken, replaced: true }]), 'waiting');
});

test('goes on only from where the new primary left', () => {
  const history = '1\t0/5000060\tno recovery target specified\n\n2\t1/A0\tno recovery target specified\n';
  assert.equal(canContinue(history, 1, '0/5000060'), true);
  assert.equal(canContinue(history, 1, '0/5000061'), false);
  assert.equal(canContinue(history, 2, '0/FF000000'), true);
  assert.equal(canContinue(history, 2, '1/A1'), false);
  assert.equal(canContinue(history, 3, '0/1'), false);
});

test('the password is never in the setting that Postgres logs', () => {
  const first = connectionTo(`user=replicator password=made-up channel_binding=require host=10.0.0.1 port=5432`, '10.0.0.2', '/data');
  assert.deepEqual(first, { password: 'made-up', conninfo: 'user=replicator channel_binding=require port=5432 host=10.0.0.2 passfile=/data/copy-password' });
  assert.deepEqual(connectionTo(first.conninfo, '10.0.0.3', '/data'), { password: null, conninfo: first.conninfo.replace('0.2', '0.3') });
  assert.equal(connectionTo(String.raw`password='a \'b\\' user=x`, '10.0.0.2', '/data').password, String.raw`a 'b\ `.trim());
});
