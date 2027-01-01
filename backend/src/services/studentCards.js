// Printed cards for students who are too young to type a password. A student holds
// the card up to the iPad's camera on the My Lesson page and is signed in to
// ClassPulse lessons, and to nothing else (services/lessonSignIns.js).
//
// A card works until the school year ends, on a day the school sets. Then every
// student needs a new one. One card can be replaced at any time, which also signs
// out the iPads where the old one was used.
const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const qrcode = require('qrcode-generator');
const { query, withTransaction } = require('../db');
const { seal, open } = require('./secretBox');
const { clock, formatDateTime } = require('./schoolTime');
const { publicUrl } = require('./publicUrl');
const { noFormula } = require('./spreadsheet');
const { Allowance } = require('./fairUse');
const signIns = require('./lessonSignIns');

const ALPHABET  = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0 or 1
const LENGTH    = 16; // 80 random bits
const CODE      = new RegExp(`^[${ALPHABET}]{${LENGTH}}$`);
const END_KEY   = 'student_cards_end';
const KEEP_DAYS = 365;
const PAGE      = 50;

const generate = () => Array.from({ length: LENGTH }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
const hashOf   = (code) => crypto.createHash('sha256').update(code).digest('hex');
const today    = () => clock().date;

// --- The end of the school year ---

// The last day that today's cards work. The day goes on by a year when it is over.
async function endsOn() {
  const { rows: [row] } = await query('SELECT value FROM settings WHERE key = $1', [END_KEY]);
  const now = today();
  const [, year, day] = /^(\d{4})-(\d\d-\d\d)$/.exec(row?.value || '') || [null, now.slice(0, 4), '07-31'];
  let at = Number(year);
  while (`${at}-${day}` < now) at += 1;
  return `${at}-${day}`;
}

// Cards that work now get the new day. One that is over stays over.
async function setEndsOn(date, actorId) {
  const real = /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(new Date(date)) && new Date(date).toISOString().startsWith(date) && !date.endsWith('-02-29');
  const now = today();
  if (!real || date < now || date > `${Number(now.slice(0, 4)) + 2}${now.slice(4)}`) return 'Choose a day from today until two years from now';
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [END_KEY, date]);
    await client.query('UPDATE student_cards SET ends_on = $1 WHERE replaced_at IS NULL AND ends_on >= $2', [date, now]);
    await client.query('UPDATE lesson_sign_ins SET ends_on = $1 WHERE ended_at IS NULL AND ends_on >= $2', [date, now]);
    await client.query(`INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, 'student_cards_end', 'settings', $2)`,
      [actorId, JSON.stringify({ ends_on: date })]);
  });
  return null;
}

// --- Making and replacing ---

async function make(client, studentId, ends) {
  const code = generate();
  await client.query('UPDATE student_cards SET replaced_at = NOW(), code_sealed = NULL WHERE student_id = $1 AND replaced_at IS NULL', [studentId]);
  await client.query('INSERT INTO student_cards (student_id, code_hash, code_sealed, ends_on) VALUES ($1, $2, $3, $4)', [studentId, hashOf(code), seal(code), ends]);
  return code;
}

// A new card for one student. Returns false when it isn't a student.
async function replace(studentId, actorId) {
  const ends = await endsOn();
  const done = await withTransaction(async (client) => {
    const { rows: [student] } = await client.query(`SELECT id FROM users WHERE id = $1 AND role = 'student' FOR UPDATE`, [studentId]);
    if (!student) return false;
    await make(client, studentId, ends);
    await client.query(`INSERT INTO audit_log (actor_id, action, target_type, target_id) VALUES ($1, 'student_card_replaced', 'user', $2)`, [actorId, studentId]);
    return true;
  });
  if (done) await signIns.endForReplacedCards(studentId);
  return done;
}

// The codes of these students' cards, in the same order. Who has no card that
// works, or one that can't be read any more, gets a new one.
async function forPrinting(studentIds) {
  const ends = await endsOn();
  return withTransaction(async (client) => {
    const { rows: students } = await client.query(
      `SELECT id, COALESCE(full_name, email) AS name FROM users WHERE id = ANY($1) AND role = 'student' AND is_active ORDER BY id FOR UPDATE`, [studentIds]);
    const { rows: cards } = await client.query(
      'SELECT student_id, code_sealed FROM student_cards WHERE student_id = ANY($1) AND replaced_at IS NULL AND ends_on >= $2', [studentIds, today()]);
    const codes = new Map(cards.map(c => [c.student_id, open(c.code_sealed)]));
    for (const s of students) s.code = codes.get(s.id) || await make(client, s.id, ends);
    return { ends, students: studentIds.map(id => students.find(s => s.id === id)).filter(Boolean) };
  });
}

// --- The sheet to print: eight cards on a page, to cut along the lines ---

// PDF's own fonts know the letters of Western Europe. Others lose their accent.
const printable = (text) => [...text].map(c => (c.charCodeAt(0) < 256 ? c : c.normalize('NFD').replace(/[^\x20-\xff]/g, '') || '?')).join('');
const longDate = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });
const CARD = { w: 252, h: 162, qr: 118, perPage: 8 };

async function pdf(studentIds) {
  const { ends, students } = await forPrinting(studentIds);
  const { url } = await publicUrl();
  const base = url.replace(/\/+$/, '');
  const doc = new PDFDocument({ size: 'LETTER', margin: 0, autoFirstPage: false, info: { Title: 'Student Cards' } });
  const chunks = [];
  const done = new Promise((resolve, reject) => { doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  students.forEach((student, i) => {
    const at = i % CARD.perPage;
    if (!at) doc.addPage();
    const x = (612 - 2 * CARD.w) / 2 + (at % 2) * CARD.w;
    const y = (792 - 4 * CARD.h) / 2 + Math.floor(at / 2) * CARD.h;
    doc.rect(x, y, CARD.w, CARD.h).dash(3, { space: 3 }).lineWidth(0.5).strokeColor('#94a3b8').stroke().undash();

    // The iPad's own Camera app can open this address too.
    const qr = qrcode(0, 'M');
    qr.addData(`${base}/my-lesson#${student.code}`);
    qr.make();
    const n = qr.getModuleCount(), size = CARD.qr / n, qx = x + 14, qy = y + (CARD.h - CARD.qr) / 2;
    for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) doc.rect(qx + c * size, qy + r * size, size + 0.05, size + 0.05);
    doc.fill('#000000');

    const left = qx + CARD.qr + 12, width = x + CARD.w - 10 - left;
    const name = printable(student.name);
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#1d4ed8').text('My Lesson', left, qy + 2, { width });
    let font = 17;
    doc.fontSize(font);
    while (font > 8 && (name.split(/\s+/).some(w => doc.widthOfString(w) > width) || doc.heightOfString(name, { width }) > 66)) doc.fontSize(font -= 1);
    doc.fillColor('#0f172a').text(name, left, qy + 18, { width, height: 70, ellipsis: true });
    doc.font('Helvetica').fontSize(7).fillColor('#475569').text(`Works until ${longDate(ends)}`, left, qy + CARD.qr - 18, { width });
  });
  if (!students.length) doc.addPage().fontSize(14).text('No students to print a card for.', 60, 60);
  doc.end();
  return done;
}

// --- Signing in with a card ---

// Tries with an old card are written down, but one card can't fill the list.
const tries = new Allowance({ burst: 20, perSecond: 1 / 60 });
const log = (studentId, method, result, device) => query(
  'INSERT INTO lesson_sign_in_log (student_id, method, result, device_name, serial, ip) VALUES ($1, $2, $3, $4, $5, $6)',
  [studentId, method, result, device.name, device.serial, device.ip]);

// Returns { token } or { result: 'unknown' | 'replaced' | 'ended' | 'off' }.
async function use(code, { shared, device }) {
  if (typeof code !== 'string' || !CODE.test(code)) return { result: 'unknown' };
  const { rows: [card] } = await query(
    `SELECT c.id, c.replaced_at, c.ends_on < $2::date AS over, u.id AS student_id, u.email, u.is_active AND u.role = 'student' AS on
     FROM student_cards c JOIN users u ON u.id = c.student_id WHERE c.code_hash = $1`, [hashOf(code), today()]);
  if (!card) return { result: 'unknown' };
  const result = card.over ? 'ended' : card.replaced_at ? 'replaced' : card.on ? 'ok' : 'off';
  if (result === 'ok' || tries.take(card.id)) await log(card.student_id, 'card', result, device);
  if (result !== 'ok') return { result };
  return { token: await signIns.start({ id: card.student_id, email: card.email }, { cardId: card.id, shared, ends: await endsOn() }) };
}

// After Google sign-in on the My Lesson page: the same kind of sign-in, without a card.
async function afterGoogle(studentId, device) {
  const { rows: [student] } = await query(`SELECT id, email FROM users WHERE id = $1 AND role = 'student' AND is_active`, [studentId]);
  if (!student) return null;
  await log(student.id, 'google', 'ok', device);
  return signIns.start(student, { shared: false, ends: await endsOn() });
}

// --- Lists ---

const COLUMNS = `u.id, COALESCE(u.full_name, u.email) AS name, u.email, c.created_at, c.id IS NOT NULL AS has_card,
  (SELECT MAX(at) FROM lesson_sign_in_log l WHERE l.student_id = u.id AND l.method = 'card' AND l.result = 'ok') AS last_used_at`;
const CARDS = `LEFT JOIN student_cards c ON c.student_id = u.id AND c.replaced_at IS NULL AND c.ends_on >= $1::date`;
const like = (text) => (typeof text === 'string' && text.trim() ? `%${text.trim().slice(0, 100).replace(/[\\%_]/g, '\\$&')}%` : null);
const offset = (page) => (Math.max(1, parseInt(page, 10) || 1) - 1) * PAGE;

const ofClass = async (classId) => (await query(
  `SELECT ${COLUMNS} FROM class_members m JOIN users u ON u.id = m.student_id ${CARDS}
   WHERE m.class_id = $2 AND u.is_active ORDER BY u.full_name, u.email`, [today(), classId])).rows;

async function students({ search, page }) {
  const { rows } = await query(
    `SELECT ${COLUMNS}, COUNT(*) OVER ()::int AS total FROM users u ${CARDS}
     WHERE u.role = 'student' AND u.is_active AND ($2::text IS NULL OR u.full_name ILIKE $2 OR u.email ILIKE $2)
     ORDER BY u.full_name, u.email, u.id LIMIT ${PAGE} OFFSET $3`, [today(), like(search), offset(page)]);
  return { students: rows.map(({ total, ...s }) => s), pages: Math.ceil((rows[0]?.total || 0) / PAGE) };
}

const RESULTS = { ok: 'Signed in', replaced: 'Tried a replaced card', ended: 'Tried a card from last school year', off: 'Account is turned off' };
const USES = `FROM lesson_sign_in_log l JOIN users u ON u.id = l.student_id
  WHERE ($1::text IS NULL OR u.full_name ILIKE $1 OR u.email ILIKE $1)
    AND ($2::boolean IS NULL OR (l.result <> 'ok') = $2)`;
const filters = ({ search, show }) => [like(search), show === 'refused' ? true : show === 'signed_in' ? false : null];

async function uses(filter, limit = PAGE) {
  const { rows } = await query(
    `SELECT l.id, l.student_id, COALESCE(u.full_name, u.email) AS name, l.method, l.result, l.device_name, l.serial, l.ip, l.at, COUNT(*) OVER ()::int AS total
     ${USES} ORDER BY l.at DESC, l.id DESC LIMIT $3 OFFSET $4`, [...filters(filter), limit, limit === PAGE ? offset(filter.page) : 0]);
  return { uses: rows.map(({ total, ...r }) => r), pages: Math.ceil((rows[0]?.total || 0) / limit) };
}

async function csv(filter) {
  const cell = v => `"${noFormula(v).replace(/"/g, '""')}"`;
  const { uses: rows } = await uses(filter, 20_000);
  return '\uFEFF' + [['When', 'Student', 'With', 'Result', 'iPad', 'Serial number', 'Address'],
    ...rows.map(r => [formatDateTime(r.at), r.name, r.method === 'card' ? 'Card' : 'Google', RESULTS[r.result], r.device_name, r.serial, r.ip]),
  ].map(row => row.map(cell).join(',')).join('\r\n');
}

// How much cards are used: for the Student Cards page, and for other reports.
async function totals() {
  const { rows: [row] } = await query(
    `SELECT (SELECT COUNT(*)::int FROM student_cards c JOIN users u ON u.id = c.student_id WHERE c.replaced_at IS NULL AND c.ends_on >= $1::date AND u.is_active) AS cards,
            COUNT(*) FILTER (WHERE method = 'card' AND result = 'ok')::int AS signed_in_7d,
            COUNT(DISTINCT student_id) FILTER (WHERE method = 'card' AND result = 'ok')::int AS students_7d,
            COUNT(*) FILTER (WHERE result IN ('replaced', 'ended'))::int AS old_7d
     FROM lesson_sign_in_log WHERE at > NOW() - INTERVAL '7 days'`, [today()]);
  return row;
}

async function prune() {
  await query('DELETE FROM lesson_sign_in_log WHERE at < NOW() - make_interval(days => $1)', [KEEP_DAYS]);
  await query(`DELETE FROM lesson_sign_ins WHERE ended_at < NOW() - INTERVAL '7 days' OR ends_on < CURRENT_DATE - 7 OR (shared AND created_at < NOW() - INTERVAL '7 days')`);
  await query('DELETE FROM student_cards WHERE (replaced_at IS NOT NULL OR ends_on < CURRENT_DATE) AND GREATEST(replaced_at, ends_on) < NOW() - make_interval(days => $1)', [KEEP_DAYS]);
}

module.exports = { endsOn, setEndsOn, replace, forPrinting, pdf, use, afterGoogle, ofClass, students, uses, csv, totals, prune, RESULTS };
