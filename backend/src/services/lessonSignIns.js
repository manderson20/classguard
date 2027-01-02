// The sign-in of the My Lesson page on iPads. It opens ClassPulse lessons and
// nothing else in ClassGuard, because a printed card can get lost, and a student's
// own iPad stays signed in all school year. Each one is a row in lesson_sign_ins
// that is looked up at every request, so ending it works right away.
const jwt    = require('jsonwebtoken');
const config = require('../config');
const events = require('../events');
const { query } = require('../db');
const { clock } = require('./schoolTime');

// Everything such a sign-in may ask for, as 'METHOD path' below /api.
const ALLOWED = [
  /^GET \/v1\/auth\/me$/,
  /^GET \/v1\/my-lesson$/,
  /^POST \/v1\/my-lesson\/(card|sign-out)$/,
  /^(GET|POST) \/v1\/classpulse\/join\/[^/]+$/,
  /^GET \/v1\/classpulse\/sessions\/[^/]+\/(current|cards)$/,
  /^POST \/v1\/classpulse\/sessions\/[^/]+\/(response|check|my-slide|my-video|cards\/[^/]+)$/,
  /^PUT \/v1\/classpulse\/sessions\/[^/]+\/cards\/[^/]+\/example$/,
  /^GET \/v1\/classpulse\/slide-(image|audio)\/[^/]+$/,
  /^GET \/v1\/lesson-notes\/[^/]+(\/pdf|\/slide\/[^/]+)?$/,
];
const mayAsk = (claims, method, path) => !claims?.lessonSignIn || ALLOWED.some(rule => rule.test(`${method} ${path}`));

// A shared iPad's ends by itself after a school day. The other one ends with the
// school year, which isOpen() checks: the date can change after this.
async function start({ id, email }, { cardId = null, shared, ends }) {
  const { rows: [row] } = await query(
    'INSERT INTO lesson_sign_ins (student_id, card_id, shared, ends_on) VALUES ($1, $2, $3, $4) RETURNING id', [id, cardId, shared, ends]);
  return jwt.sign({ userId: id, email, role: 'student', lessonSignIn: row.id }, config.jwt.secret, { expiresIn: shared ? '8h' : '800d' });
}

const isOpen = async (claims) => (await query(
  `SELECT 1 FROM lesson_sign_ins s JOIN users u ON u.id = s.student_id
   WHERE s.id = $1 AND s.ended_at IS NULL AND s.ends_on >= $2::date AND u.is_active AND u.role = 'student'`,
  [claims.lessonSignIn, clock().date])).rows.length > 0;

const tell = (rows) => { if (rows.length) events.emit('lesson:signed_out', { ids: rows.map(r => r.id) }); };
const end = (id) => query('UPDATE lesson_sign_ins SET ended_at = NOW() WHERE id = $1 AND ended_at IS NULL RETURNING id', [id]).then(({ rows }) => tell(rows));
// Where a card was used that has been replaced since.
const endForReplacedCards = (studentId) => query(
  `UPDATE lesson_sign_ins s SET ended_at = NOW() FROM student_cards c
   WHERE c.id = s.card_id AND c.student_id = $1 AND c.replaced_at IS NOT NULL AND s.ended_at IS NULL RETURNING s.id`, [studentId]).then(({ rows }) => tell(rows));

module.exports = { mayAsk, start, isOpen, end, endForReplacedCards };
