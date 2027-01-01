// Part of a WHERE that finds someone by part of their name or email address.
// Adds the text to params. columns: the two columns to look in.
module.exports = function personFilter(columns, text, params) {
  params.push(`%${String(text).trim().replace(/[\\%_]/g, '\\$&')}%`);
  return `(${columns.map(c => `${c} ILIKE $${params.length}`).join(' OR ')})`;
};
