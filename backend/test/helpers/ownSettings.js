// Settings that only this test file sees. The files run side by side on one database,
// so a test that changed a setting of the whole district would change it for the others
// too. Call this before the code under test is loaded.
const db = require('../../src/db');

module.exports = values => {
  const real = db.pool.query.bind(db.pool); // db.query goes through it too
  db.pool.query = (sql, params) => {
    const key = typeof sql === 'string' && /FROM settings WHERE key = /i.test(sql) ? sql.match(/key = '([^']+)'/)?.[1] || params?.[0] : null;
    return key && Object.hasOwn(values, key)
      ? Promise.resolve({ rows: values[key] === null ? [] : [{ key, value: values[key] }] }) : real(sql, params);
  };
  return values;
};
