// Which sites the picture check leaves alone. Run: npm test
import test   from 'node:test';
import assert from 'node:assert/strict';
import { hostOf, isSkipped, isVector } from '../src/lib/imageRules.js';

test('skips a listed site and its subdomains, and nothing else', () => {
  const skip = ['art.example'];
  assert.ok(isSkipped(hostOf('https://www.art.example/x'), skip));
  assert.ok(isSkipped(hostOf('https://shop.art.example/'), skip));
  assert.ok(!isSkipped(hostOf('https://smart.example/'), skip));
  assert.ok(!isSkipped(hostOf('not an address'), skip));
  assert.ok(!isSkipped('art.example'));
});

test('only drawings are left out of the check', () => {
  for (const src of ['data:image/svg+xml,x', 'https://a.example/logo.SVG?v=2', '/logo.svg']) assert.ok(isVector(src), src);
  for (const src of ['https://a.example/photo.jpg?x=.svg', '/photo.jpg#.svg', 'data:image/png;base64,x']) assert.ok(!isVector(src), src);
});
