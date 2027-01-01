// Every "ON CONFLICT (columns)" needs a matching unique rule in the database.
// Without one Postgres refuses the whole statement, every time.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DB_WATCHDOG = 'off';
const db = HAS_DB && require('../src/db');
after(() => HAS_DB && db.pool.end());

test('every ON CONFLICT has its unique rule', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const src = path.join(__dirname, '../src');
  const bad = [];
  let found = 0;
  for (const file of fs.readdirSync(src, { recursive: true }).filter(f => f.endsWith('.js'))) {
    const code = fs.readFileSync(path.join(src, file), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    const inserts = [...code.matchAll(/INSERT\s+INTO\s+(\w+)/g)];
    const targets = /ON\s+CONFLICT\s*(\((?:[^()]|\([^()]*\))*\)(?:\s*WHERE[^`]*?(?=\bDO\b)|\s*WHERE[^`']*)?)/g;
    for (const m of code.matchAll(targets)) {
      found++;
      // A clause kept in a variable can come before its INSERT.
      const tables = [inserts.findLast(i => i.index < m.index), inserts.find(i => i.index > m.index)].filter(Boolean);
      const errors = [];
      for (const [, table] of tables) {
        // EXPLAIN makes Postgres look for the rule without writing anything.
        try { await db.pool.query(`EXPLAIN INSERT INTO ${table} DEFAULT VALUES ON CONFLICT ${m[1]} DO NOTHING`); break; } catch (err) { errors.push(`${table}: ${err.message}`); }
      }
      if (errors.length === tables.length) bad.push(`${file} ${m[1]} ${errors[0]}`);
    }
  }
  assert.ok(found > 100, `found ${found}`);
  assert.deepEqual(bad, []);
});
