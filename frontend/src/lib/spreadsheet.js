// The same rule as backend/src/services/spreadsheet.js: a spreadsheet runs a cell
// that starts with one of these, and names come from devices and people.
export const csvCell = (v) => `"${String(v ?? '').replace(/^(?=[=@\t\r]|[+-](?![\d\s().-]*$))/, "'").replace(/"/g, '""')}"`;
