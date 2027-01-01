const { test } = require('node:test');
const assert = require('node:assert/strict');
const { noFormula } = require('../src/services/spreadsheet');

test('a name can never run as a formula, and numbers stay numbers', () => {
  for (const bad of ['=1+1', '@SUM(A1)', '+cmd|x', "-2+cmd|' /C calc'!A0", '\t=1', '\r=1']) assert.equal(noFormula(bad), `'${bad}`);
  for (const good of ['-5', '+1 417-555-0100', '(417) 555-0100', 'a=b', '', '10.1.2.3']) assert.equal(noFormula(good), good);
  assert.equal(noFormula(null), '');
  assert.equal(noFormula(0), '0');
});
