// A standby may only take over when the primary is really gone.
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isGone } = require('../src/services/primaryVote');

test('two servers: the standby decides alone', () => {
  assert.equal(isGone(false, []), true);
  assert.equal(isGone(true, []), false);
});

test('three or more: most have to agree, and no answer is not a yes', () => {
  assert.equal(isGone(false, [false]), true);
  assert.equal(isGone(false, [true]), false);
  assert.equal(isGone(false, [null]), false, 'cut off from both others');
  assert.equal(isGone(true, [false]), false);
  assert.equal(isGone(false, [false, null]), true, 'two of three');
  assert.equal(isGone(false, [null, null]), false);
  assert.equal(isGone(false, [false, null, null]), false, 'two of four');
  assert.equal(isGone(true, [false, false]), false, 'this one still reaches it');
});
