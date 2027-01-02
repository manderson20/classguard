// One student's browsing history as a file, for investigations and records requests.
// Every file is recorded in the Device View Audit before it is made.
const PDFDocument = require('pdfkit');
const { query } = require('../db');
const { dayEdge, getTimeZone } = require('./schoolTime');
const { noFormula } = require('./spreadsheet');

// On paper that is about 550 pages. A spreadsheet has no limit.
const MAX_IN_PDF = 10_000;
const BATCH = 1000;

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// The same words as frontend/src/lib/blockReason.js.
const REASONS = {
  deny_list: 'on a block list', url_rule: 'blocked web address', blocklist: 'on a downloaded list',
  default_deny: 'not on the allow list', direct_ip: 'address made of numbers', lesson_mode: 'not part of this lesson',
  penalty_box: 'Penalty Box', lockdown: 'locked test', google_lens: 'Google Lens is off',
  policy: 'school policy', safety_check_unavailable: 'could not be checked',
};
const reason = r => (!r ? '' : r.startsWith('category:') ? `category ${r.slice(9).replace(/_/g, ' ')}` : REASONS[r] || r);

// Before 0.95.0 a page that was closed left the same kind of line as one that was
// opened (closed is NULL there). Unless the line says more, nobody can tell which.
const UNSURE = 'Opened or closed';
const result = row => (row.action === 'blocked' ? 'Blocked' : row.action || row.closed === false ? 'Opened' : UNSURE);

const isDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);

// from and to: whole school days, both included.
async function period({ from, to }) {
  if (!isDay(from) || !isDay(to)) throw fail('Choose a start and an end date');
  if (from > to) throw fail('The start date is after the end date');
  // Not later than now, so that the count and the file are about the same pages.
  return { days: { from, to }, start: await dayEdge(from), end: new Date(Math.min(await dayEdge(to, { end: true }), Date.now())) };
}

const THEIRS = 'user_id = $1 AND visited_at >= $2 AND visited_at < $3 AND closed IS NOT TRUE';

async function summary(studentId, p) {
  const [{ rows: [n] }, { rows: [oldest] }] = await Promise.all([
    query(`SELECT COUNT(*)::int AS pages, COUNT(*) FILTER (WHERE action = 'blocked')::int AS blocked,
                  COUNT(*) FILTER (WHERE action IS NULL AND closed IS NULL)::int AS unsure
           FROM browser_history WHERE ${THEIRS}`, [studentId, p.start, p.end]),
    // Of all students: what is older was deleted, or is from before ClassHawk.
    query('SELECT visited_at AS at FROM browser_history ORDER BY visited_at LIMIT 1'),
  ]);
  return { ...n, nothing_before: !oldest || oldest.at > p.start ? oldest?.at || p.end : null, pdf: n.pages <= MAX_IN_PDF };
}

// Oldest first, a batch at a time. The cursor is text, because a Date loses the microseconds.
async function* visits(studentId, p) {
  let last = null;
  for (;;) {
    const { rows } = await query(
      `SELECT id, url, title, action, block_reason, closed, visited_at, visited_at::text AS cursor FROM browser_history
       WHERE ${THEIRS} ${last ? 'AND (visited_at, id) > ($4::timestamptz, $5::bigint)' : ''}
       ORDER BY browser_history.visited_at, id LIMIT ${BATCH}`, [studentId, p.start, p.end, ...(last ? [last.cursor, last.id] : [])]);
    yield* rows;
    if (rows.length < BATCH) return;
    last = rows.at(-1);
  }
}

// One formatter for the whole file: making one for each line is slow.
function clockOf(zone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const long  = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const time  = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', second: '2-digit' });
  return {
    day: at => long.format(at), time: at => time.format(at),
    sortable: at => { const x = Object.fromEntries(parts.formatToParts(at).map(q => [q.type, q.value])); return [`${x.year}-${x.month}-${x.day}`, `${x.hour}:${x.minute}:${x.second}`]; },
  };
}

async function* csv(student, p) {
  const clock = clockOf(await getTimeZone());
  const line = cells => `${cells.map(v => `"${noFormula(v).replace(/"/g, '""')}"`).join(',')}\r\n`;
  yield `\uFEFF${line(['Date', 'Time', 'Student', 'Email', 'Result', 'Why blocked', 'Page', 'Address'])}`;
  for await (const v of visits(student.id, p)) {
    yield line([...clock.sortable(v.visited_at), student.full_name, student.email, result(v), v.action === 'blocked' ? reason(v.block_reason) : '', v.title, v.url]);
  }
}

// The fonts every PDF reader has know Western European letters only.
const printable = text => String(text ?? '').replace(/\s+/g, ' ').replace(/[^\x20-\x7e\xa0-\xff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac\u2122]/gu, '?');

async function pdf(student, p, totals, madeBy) {
  const zone = await getTimeZone(), clock = clockOf(zone);
  const { rows: [school] } = await query(`SELECT value FROM settings WHERE key = 'blockpage_school_name'`);
  const name = printable(student.full_name || student.email);
  const doc = new PDFDocument({ size: 'LETTER', margins: { top: 50, bottom: 50, left: 50, right: 50 }, bufferPages: true, info: { Title: `Browsing History: ${name}`, Creator: 'ClassHawk' } });
  const chunks = [];
  doc.on('data', c => chunks.push(c));
  const done = new Promise((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  const DARK = '#0f172a', GRAY = '#475569', RED = '#b91c1c', LINE = '#cbd5e1';
  const X = 50, W = 512, BOTTOM = 730, PAGE = 70, PAGE_W = 312, RESULT = 392;
  const write = (text, x, y, { font = 'Helvetica', size = 9, color = DARK, ...options }) => doc.font(font).fontSize(size).fillColor(color).text(text, x, y, options);
  const height = (text, width, font, size) => (text ? doc.font(font).fontSize(size).heightOfString(text, { width }) : 0);

  if (school?.value) write(printable(school.value), X, 50, { size: 11, color: GRAY, width: W });
  write('Browsing History', X, doc.y + 2, { font: 'Helvetica-Bold', size: 18, width: W });
  doc.moveDown(0.5);
  const day = d => new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
  const number = (n, what) => `${n.toLocaleString('en-US')} ${n === 1 ? what : `${what}s`}`;
  const about = [
    ['Student', student.full_name ? `${name} (${student.email})` : name], student.grade_level && ['Grade', printable(student.grade_level)],
    ['Period', p.days.from === p.days.to ? day(p.days.from) : `${day(p.days.from)} to ${day(p.days.to)}`],
    ['Pages', `${number(totals.pages, 'page')}, ${totals.blocked.toLocaleString('en-US')} of them blocked`],
    ['Made', `${clock.day(new Date())}, ${clock.time(new Date())}, by ${printable(madeBy)}`], ['Times', `${zone.replace(/_/g, ' ')} time`],
  ].filter(Boolean);
  for (const [label, text] of about) {
    const y = doc.y + 3;
    write(label, X, y, { size: 10, color: GRAY, width: 60 });
    write(text, X + 60, y, { size: 10, width: W - 60 });
  }
  const notes = [
    'Pages that the student opened, or tried to open, in Chrome with the ClassHawk extension. Other browsers and apps aren\'t in this list.',
    totals.nothing_before && `ClassHawk has no browsing history from before ${clock.day(totals.nothing_before)}, ${clock.time(totals.nothing_before)}.`,
    totals.unsure > 0 && `"${UNSURE}" is from before ClassHawk recorded the difference. The student had the page open, but the line can be about closing it.`,
    'A question mark can stand for a letter or symbol that this file can\'t show. The spreadsheet has the exact text.',
  ].filter(Boolean);
  write(notes.join(' '), X, doc.y + 10, { color: GRAY, width: W });
  doc.y += 10;

  let today = null;
  const heading = more => {
    write(today + (more ? ' (continued)' : ''), X, doc.y + 8, { font: 'Helvetica-Bold', size: 11, width: W });
    doc.y += 4;
  };
  if (!totals.pages) write('No pages in this period.', X, doc.y + 8, { size: 11, width: W });
  for await (const v of visits(student.id, p)) {
    const title = printable(v.title), url = printable(v.url), what = result(v), why = what === 'Blocked' ? printable(reason(v.block_reason)) : '';
    const titleHeight = height(title, PAGE_W, 'Helvetica', 9);
    const tall = Math.max(titleHeight + height(url, PAGE_W, 'Helvetica', 7.5), height(what, W - RESULT, 'Helvetica-Bold', 9) + height(why, W - RESULT, 'Helvetica', 7.5)) + 8;
    const date = clock.day(v.visited_at), first = date !== today;
    today = date;
    if (doc.y + tall + (first ? 28 : 0) > BOTTOM) { doc.addPage(); heading(!first); } else if (first) heading(false);
    const y = doc.y + 4;
    doc.moveTo(X, y - 4).lineTo(X + W, y - 4).lineWidth(0.5).strokeColor(LINE).stroke();
    write(clock.time(v.visited_at), X, y, { color: GRAY, width: PAGE - 4 });
    if (title) write(title, X + PAGE, y, { width: PAGE_W });
    write(url, X + PAGE, y + titleHeight, { size: 7.5, color: GRAY, width: PAGE_W });
    write(what, X + RESULT, y, { font: what === 'Blocked' ? 'Helvetica-Bold' : 'Helvetica', color: what === 'Blocked' ? RED : DARK, width: W - RESULT });
    if (why) write(why, X + RESULT, doc.y, { size: 7.5, color: GRAY, width: W - RESULT });
    doc.y = y - 4 + tall;
  }

  const { count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0; // or writing down there starts a new page
    write(name, X, 752, { size: 8, color: GRAY, width: W / 2, height: 10, ellipsis: true });
    write(`Page ${i + 1} of ${count}`, X + W / 2, 752, { size: 8, color: GRAY, width: W / 2, align: 'right' });
  }
  doc.end();
  return done;
}

module.exports = { MAX_IN_PDF, period, summary, visits, csv, pdf, printable };
