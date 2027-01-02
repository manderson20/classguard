const { query } = require('../db');
const { WITH_OPTIONS } = require('./classpulseAnswers');

// The most options a question can have: keeps lists that people send bounded
const MAX_OPTIONS = 26;

async function drawingAllowed() {
  const { rows: [row] } = await query(`SELECT value FROM settings WHERE key = 'classpulse_drawing_enabled'`);
  return row?.value !== 'false';
}

// The options a teacher sent, or null when there are none to change. A poll has no right answer.
function cleanOptions(kind, options) {
  if (!Array.isArray(options)) return null;
  if (!WITH_OPTIONS.includes(kind)) return [];
  return options.filter(o => typeof o?.text === 'string' && o.text.trim()).slice(0, MAX_OPTIONS)
    .map(o => ({ id: o.id, text: o.text.trim().slice(0, 300), is_correct: kind !== 'poll' && o.is_correct === true }));
}

// An option keeps its id, so that answers already given still point to it.
// The positions move out of the way first, because each may be used once.
async function saveOptions(client, questionId, options) {
  const { rows: old } = await client.query(
    'UPDATE classpulse_question_options SET position = -position - 1 WHERE question_id = $1 RETURNING id', [questionId]);
  const left = new Set(old.map(o => o.id));
  for (const [i, o] of options.entries()) {
    if (left.delete(o.id)) {
      await client.query('UPDATE classpulse_question_options SET text = $2, is_correct = $3, position = $4 WHERE id = $1', [o.id, o.text, o.is_correct, i + 1]);
    } else {
      await client.query('INSERT INTO classpulse_question_options (question_id, text, is_correct, position) VALUES ($1, $2, $3, $4)', [questionId, o.text, o.is_correct, i + 1]);
    }
  }
  await client.query('DELETE FROM classpulse_question_options WHERE question_id = $1 AND position < 0', [questionId]);
}

module.exports = { drawingAllowed, cleanOptions, saveOptions };
