// Which release notes System Updates shows for an update.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { between } = require('../src/services/changelog');

const CHANGELOG = `# Changelog

Intro with a list:
- **MAJOR** — big

---

## [Unreleased]

- Not out yet

## [0.10.0] - 2027-01-02

Opening text with a [link](https://example.test)
over two lines.

### Changed

- **One** thing

---

## [0.9.1] - 2027-01-01

### Fixed

- **The list** shows \`all\` of it,
  also here.
- Second item

## [0.9.0]

- Older

## [0.8.0] - 2026-12-01

- Oldest
`;

test('lists every version the server would gain, newest first', () => {
  assert.deepEqual(between(CHANGELOG, '0.8.0', '0.10.0').map(c => [c.version, c.date]),
    [['0.10.0', '2027-01-02'], ['0.9.1', '2027-01-01'], ['0.9.0', null]]);
});

test('leaves out the installed version and versions above the one offered', () => {
  assert.deepEqual(between(CHANGELOG, '0.9.0', '0.9.1').map(c => c.version), ['0.9.1']);
  assert.deepEqual(between(CHANGELOG, '0.10.0', '0.10.0'), []);
});

test('sums up each version in one line and keeps its notes', () => {
  const [a, b, c] = between(CHANGELOG, '0.8.0', '0.10.0');
  assert.equal(a.summary, 'Opening text with a link over two lines.');
  assert.equal(b.summary, 'The list shows all of it, also here.');
  assert.equal(c.summary, 'Older');
  assert.match(a.notes, /^Opening text[^]*- \*\*One\*\* thing$/);
  assert.doesNotMatch(b.notes, /0\.9\.0|Older/);
});

test('reads the real changelog', () => {
  const text = fs.readFileSync(path.join(__dirname, '../../CHANGELOG.md'), 'utf8');
  const changes = between(text, '0.57.5', '0.68.1');
  assert.equal(changes[0].version, '0.68.1');
  assert.ok(changes.length > 10);
  assert.ok(changes.every(c => c.summary && c.notes));
});
