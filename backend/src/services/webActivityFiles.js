// The lists of services/webActivity.js as a PDF and as a spreadsheet.
const PDFDocument = require('pdfkit');
const { FEWEST } = require('./webActivity');
const { formatDateTime, formatDate } = require('./schoolTime');
const { noFormula } = require('./spreadsheet');
const { printable } = require('./studentHistory');

const IN_PDF = 25;
const NAMES = { sites: 'Top Sites', searches: 'Top Searches', videos: 'Top Videos' };
const ONE = { sites: 'Site', searches: 'Search', videos: 'Video' };
const TIMES = { sites: 'Pages', searches: 'Times', videos: 'Times' };

function csv(lists) {
  const line = cells => `${cells.map(v => `"${noFormula(v).replace(/"/g, '""')}"`).join(',')}\r\n`;
  let out = `\uFEFF${line(['List', 'Name', 'Where', 'Students', 'Times', 'Blocked'])}`;
  for (const [kind, { items }] of Object.entries(lists)) {
    for (const i of items) out += line([NAMES[kind], i.name, i.url || i.where?.join(', '), i.students, i.visits, i.blocked]);
  }
  return out;
}

const dayName = d => new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });

function pdf(lists, { period, covers, since }) {
  const doc = new PDFDocument({ size: 'LETTER', margins: { top: 50, bottom: 40, left: 50, right: 50 }, info: { Title: 'Web Activity', Creator: 'ClassHawk' } });
  const chunks = [];
  doc.on('data', c => chunks.push(c));
  const done = new Promise((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  const DARK = '#0f172a', GRAY = '#475569', LINE = '#cbd5e1', X = 50, W = 512, ROW = 17, BOTTOM = 745;
  const COLUMNS = [[X, 24, 'left'], [X + 24, 308, 'left'], [X + 340, 56, 'right'], [X + 398, 56, 'right'], [X + 456, 56, 'right']];
  const write = (text, x, y, { font = 'Helvetica', size = 9, color = DARK, ...options } = {}) => doc.font(font).fontSize(size).fillColor(color).text(text, x, y, options);
  const row = (cells, y, style) => cells.forEach((cell, i) => {
    const [x, width, align] = COLUMNS[i];
    write(String(cell), x, y, { width, align, height: 11, ellipsis: true, lineBreak: true, ...style });
  });

  write('Web Activity', X, 50, { font: 'Helvetica-Bold', size: 18, width: W });
  write(`${printable(covers)}, ${dayName(period.from)} to ${dayName(period.to)}`, X, doc.y + 2, { size: 11, width: W });
  write([
    'What students opened, or tried to open, in Chrome with the ClassHawk extension.',
    `Only what at least ${FEWEST} different students used is listed, so that a line never points to one student.`,
    since && `ClassHawk has no browsing history from before ${formatDate(since)}.`, `Made ${formatDateTime(new Date())}.`,
  ].filter(Boolean).join(' '), X, doc.y + 6, { color: GRAY, width: W });

  let y = doc.y + 18;
  for (const [kind, found] of Object.entries(lists)) {
    const head = more => {
      write(NAMES[kind] + (more ? ' (continued)' : ''), X, y, { font: 'Helvetica-Bold', size: 13, width: W });
      y += 20;
      if (!found.items.length) return;
      row(['', ONE[kind], 'Students', TIMES[kind], 'Blocked'], y, { font: 'Helvetica-Bold', color: GRAY });
      y += ROW - 2;
    };
    if (y + 20 + 4 * ROW > BOTTOM) { doc.addPage(); y = 50; }
    head(false);
    if (!found.items.length) { write(`Nothing that at least ${FEWEST} students used.`, X, y, { color: GRAY, width: W }); y += ROW; }
    found.items.slice(0, IN_PDF).forEach((item, i) => {
      if (y + ROW > BOTTOM) { doc.addPage(); y = 50; head(true); }
      doc.moveTo(X, y - 4).lineTo(X + W, y - 4).lineWidth(0.5).strokeColor(LINE).stroke();
      row([i + 1, printable(item.name), ...[item.students, item.visits, item.blocked].map(n => n.toLocaleString('en-US'))], y);
      y += ROW;
    });
    y += 16;
  }
  doc.end();
  return done;
}

module.exports = { csv, pdf };
