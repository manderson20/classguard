// Which sites the picture check leaves alone. Run: npm test
import test   from 'node:test';
import assert from 'node:assert/strict';
import { hostOf, isSkipped } from '../src/lib/imageRules.js';

test('skips a listed site and its subdomains, and nothing else', () => {
  const skip = ['art.example'];
  assert.ok(isSkipped(hostOf('https://www.art.example/x'), skip));
  assert.ok(isSkipped(hostOf('https://shop.art.example/'), skip));
  assert.ok(!isSkipped(hostOf('https://smart.example/'), skip));
  assert.ok(!isSkipped(hostOf('not an address'), skip));
  assert.ok(!isSkipped('art.example'));
});
