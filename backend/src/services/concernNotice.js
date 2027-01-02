// What an administrator accepts before self-harm detection can be turned on. Who
// accepted it, when, and the exact words are kept in notice_acceptances.
//
// Have an attorney read every change. Changing the words changes the version, and
// then the page asks for it again. Detection that is on stays on meanwhile.
const crypto = require('crypto');
const { query } = require('../db');

const KEY = 'self_harm_detection';
const TITLE = 'Before You Turn On Self-Harm Detection';
const PARAGRAPHS = [
  'ClassHawk looks for certain words and phrases in some of what students do in school-managed Chrome. It will miss some students who are at risk, and it will flag some who are not. No alert does not mean a student is safe.',
  'Alerts may be late or may not arrive, for example if a device, network, server or email system is not working. ClassHawk does not watch alerts for you and does not contact emergency services.',
  'ClassHawk does not replace staff supervision, professional judgment, your district’s crisis procedures or emergency services. Your district is responsible for deciding who receives alerts, for responding to them, and for having a plan for nights, weekends and breaks.',
  'ClassHawk is provided as is, without any warranty. To the fullest extent the law allows, its authors and contributors are not liable for any harm or loss related to a missed, late, wrong or unanswered alert.',
];
const CONFIRM = 'I have read this, and I am authorized to accept it for my district.';
const WORDING = [TITLE, ...PARAGRAPHS, CONFIRM].join('\n\n');
const VERSION = crypto.createHash('sha256').update(WORDING).digest('hex').slice(0, 12);

async function last() {
  const { rows: [row] } = await query(
    'SELECT version, name, email, accepted_at FROM notice_acceptances WHERE notice = $1 ORDER BY accepted_at DESC LIMIT 1', [KEY]);
  return row ? { ...row, current: row.version === VERSION } : null;
}

const accept = (userId, db = { query }) => db.query(
  `INSERT INTO notice_acceptances (notice, version, wording, user_id, name, email)
   SELECT $1, $2, $3, id, COALESCE(full_name, email), email FROM users WHERE id = $4`, [KEY, VERSION, WORDING, userId]);

module.exports = { TITLE, PARAGRAPHS, CONFIRM, VERSION, last, accept };
