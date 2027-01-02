// Which computers count as the school's (no browser).
import test   from 'node:test';
import assert from 'node:assert/strict';

let managed = {}, chromebook = null;
globalThis.chrome = {
  storage: { managed: { get: async () => { if (!managed) throw new Error('not managed'); return managed; } } },
  enterprise: { deviceAttributes: { getDirectoryDeviceId: async () => chromebook } },
};
const { isSchoolDevice } = await import('../src/lib/schoolDevice.js');

test('only a marked computer or a managed Chromebook', async () => {
  assert.equal(await isSchoolDevice(), false);
  managed = null;
  assert.equal(await isSchoolDevice(), false);
  managed = { schoolDevice: 'yes' };
  assert.equal(await isSchoolDevice(), false);
  managed = { schoolDevice: true };
  assert.equal(await isSchoolDevice(), true);
  managed = {}; chromebook = 'abc';
  assert.equal(await isSchoolDevice(), true);
});
