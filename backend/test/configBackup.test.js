// Every table must be in the backup, or deliberately left out of it.
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const { TABLES, NOT_BACKED_UP } = require('../src/services/configBackup');

const dir = path.join(__dirname, '../src/db/migrations');
const sql = fs.readdirSync(dir).sort().map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n')
  .replace(/--.*$/gm, '');
const names = (re) => [...sql.matchAll(re)].map(m => m[1].toLowerCase());
const dropped = new Set(names(/DROP TABLE (?:IF EXISTS )?(?:public\.)?"?(\w+)/gi));
const created = new Set(names(/CREATE TABLE (?:IF NOT EXISTS )?(?:public\.)?"?(\w+)/gi).filter(t => !dropped.has(t)));

test('every table is either in the backup or listed as left out', () => {
  assert.ok(created.size > 80);
  const listed = new Set([...TABLES, ...NOT_BACKED_UP, 'schema_migrations']);
  assert.deepEqual([...created].filter(t => !listed.has(t)), [], 'add these to TABLES or NOT_BACKED_UP in configBackup.js');
});

test('no table is listed twice', () => {
  const all = [...TABLES, ...NOT_BACKED_UP];
  assert.deepEqual(all.filter((t, i) => all.indexOf(t) !== i), []);
});
