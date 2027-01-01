// The API and the website are built from their own folders, where they can't read
// VERSION, so they show the version in their package.json. This keeps all in step.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');

test('every file has the version in VERSION', () => {
  const version = read('VERSION').trim();
  for (const dir of ['backend', 'frontend']) {
    assert.equal(JSON.parse(read(`${dir}/package.json`)).version, version, `${dir}/package.json`);
    const lock = JSON.parse(read(`${dir}/package-lock.json`));
    assert.deepEqual([lock.version, lock.packages[''].version], [version, version], `${dir}/package-lock.json`);
  }
  assert.equal(read('CHANGELOG.md').match(/^## \[([^\]]+)\]/m)[1], version, 'the first section of CHANGELOG.md');
});
