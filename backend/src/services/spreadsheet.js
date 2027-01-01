// A spreadsheet runs a cell that starts with one of these. Names come from
// devices and people, so put an apostrophe in front. Numbers and phone numbers
// such as -5 or +1 417-555-0100 stay as they are.
const noFormula = (v) => String(v ?? '').replace(/^(?=[=@\t\r]|[+-](?![\d\s().-]*$))/, "'");

module.exports = { noFormula };
