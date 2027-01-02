// What a question in ClassPulse may look like, and what a student may send as an
// answer. Everything a student sends is rebuilt here, so that only known shapes of
// a limited size reach the database, the teacher's page and the class screen.
const KINDS = {
  draw: 'drawing', drag: 'drawing', number: 'numeric',
  multiple_choice: 'choice', poll: 'choice', true_false: 'choice',
  short_answer: 'text', exit_ticket: 'text',
};
const WITH_OPTIONS = ['multiple_choice', 'poll', 'true_false'];
const NOT_GRADED = ['poll', 'exit_ticket'];
const KEPT_FROM_STUDENTS = ['answer', 'margin', 'accept'];

// Positions are thousandths of the picture's width, down as well as across, so a
// drawing fits the slide at any size.
const WIDE = 1000, HIGH = 4000;
const MAX_ITEMS = 400, MAX_NUMBERS = 16_000, MAX_MARKERS = 10, COLORS = 5;

const int = (value, min, max) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
};
const line = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const decimal = value => {
  const n = typeof value === 'string' ? Number(value.trim() || NaN) : typeof value === 'number' ? value : NaN;
  return Number.isFinite(n) && Math.abs(n) <= 1e12 ? n : null;
};

// The settings of a question, as the teacher sent them. Only what its kind uses.
function cleanSettings(kind, settings) {
  const s = settings && typeof settings === 'object' ? settings : {};
  if (kind === 'short_answer') {
    const accept = (Array.isArray(s.accept) ? s.accept : []).map(a => line(a, 200)).filter(Boolean).slice(0, 20);
    const { accept: _old, ...rest } = s;
    return { ...rest, max_chars: int(s.max_chars || 500, 50, 2000), ...(accept.length && { accept }) };
  }
  if (kind === 'poll') return { multiple: s.multiple === true };
  if (kind === 'number') {
    const answer = decimal(s.answer);
    return answer === null ? {} : { answer, margin: Math.abs(decimal(s.margin) ?? 0) };
  }
  if (kind === 'drag') {
    const markers = (Array.isArray(s.markers) ? s.markers : []).slice(0, MAX_MARKERS).map(m => line(m, 40));
    return { markers: markers.length ? markers : [''] };
  }
  return s;
}

// What a question counts for, or null when it isn't graded
function cleanPoints(kind, points) {
  const n = decimal(points);
  return NOT_GRADED.includes(kind) || !(n > 0) ? null : Math.min(1000, Math.round(n * 100) / 100) || null;
}

// How often students may answer: { tries, off_per_try, lowest_score }. Empty tries:
// they can change their answer until it closes.
function cleanTries({ tries, off_per_try: off, lowest_score: lowest }, points) {
  const n = decimal(tries);
  const part = value => { const p = decimal(value); return p > 0 && points ? Math.min(points, Math.round(p * 100) / 100) : null; };
  return n >= 1 ? { tries: Math.min(10, Math.round(n)), off_per_try: n > 1 ? part(off) : null, lowest_score: n > 1 ? part(lowest) : null }
    : { tries: null, off_per_try: null, lowest_score: null };
}

// The tries of a question, or null without a limit. Only where the server can tell
// what is right. In a video, one unless the teacher says otherwise.
const triesOf = (question, options, inVideo) => (rightAnswer(question, options) ? question.tries || (inVideo ? 1 : null) : null);

// Points for the nth try, if it is right
function worth({ points, off_per_try: off, lowest_score: lowest }, nth = 1) {
  const full = Number(points) || 0;
  return full ? Math.max(Math.min(full, Number(lowest) || 0), Math.round((full - (Number(off) || 0) * (nth - 1)) * 100) / 100, 0) : null;
}

// The score of an answer, or null when it isn't graded or a person has to look at it
function scoreOf(question, answer) {
  const right = isRight(question, answer);
  return right === null || !question.points ? null : right ? worth(question, answer.tries) : 0;
}

const forStudents = settings => Object.fromEntries(
  Object.entries(settings || {}).filter(([key]) => !KEPT_FROM_STUDENTS.includes(key)));

// true or false, or null when only a person can say: no right answer was set, or
// it is a drawing. question: { question_type, settings, right_ids }.
function isRight(question, answer) {
  const { question_type: kind, settings, right_ids: rightIds } = question;
  if (kind === 'number') {
    if (settings?.answer === undefined || answer.numeric_value === null) return null;
    // A tiny bit more than the margin: 0.1 + 0.2 isn't exactly 0.3 to a computer
    return Math.abs(Number(answer.numeric_value) - settings.answer) <= (settings.margin || 0) + 1e-9 * Math.max(1, Math.abs(settings.answer));
  }
  if (kind === 'multiple_choice' || kind === 'true_false') {
    return rightIds?.length ? (answer.option_ids || []).some(id => rightIds.includes(id)) : null;
  }
  if (kind === 'short_answer' && settings?.accept?.length) {
    const plain = text => line(text, 2000).toLowerCase().replace(/[.!?]+$/, '');
    return settings.accept.some(a => plain(a) === plain(answer.text_value));
  }
  return null;
}

// What the class sees as the right answer, or null when there is none:
// { text, option_ids }. options: the choices of the question, with is_correct.
function rightAnswer({ question_type: kind, settings }, options = []) {
  if (kind === 'multiple_choice' || kind === 'true_false') {
    const right = options.filter(o => o.is_correct);
    return right.length ? { text: right.map(o => o.text).join(', '), option_ids: right.map(o => o.id) } : null;
  }
  if (kind === 'number' && settings?.answer !== undefined) return { text: `${settings.answer}${settings.margin ? ` (give or take ${settings.margin})` : ''}` };
  if (kind === 'short_answer' && settings?.accept?.length) return { text: settings.accept[0] };
  return null;
}

function readDrawing(data) {
  let left = MAX_NUMBERS;
  const items = [];
  for (const item of Array.isArray(data?.items) ? data.items.slice(0, MAX_ITEMS) : []) {
    const c = int(item?.c, 0, COLORS - 1);
    if (Array.isArray(item?.p)) {
      const p = item.p.slice(0, Math.min(left, item.p.length) & ~1).map((n, i) => int(n, 0, i % 2 ? HIGH : WIDE));
      left -= p.length;
      if (p.length) items.push({ c, p });
    } else if (line(item?.t, 120)) {
      items.push({ c, t: line(item.t, 120), x: int(item.x, 0, WIDE), y: int(item.y, 0, HIGH) });
    }
  }
  return items.length ? { items } : null;
}

function readPlaces(data, settings) {
  const count = (settings?.markers || ['']).length;
  const places = [];
  for (const place of Array.isArray(data?.places) ? data.places.slice(0, MAX_MARKERS) : []) {
    const i = Number(place?.i);
    if (!Number.isInteger(i) || i < 0 || i >= count || places.some(p => p.i === i)) continue;
    places.push({ i, x: int(place.x, 0, WIDE), y: int(place.y, 0, HIGH) });
  }
  return places.length ? { places } : null;
}

// question: { question_type, settings, option_ids }. Gives the columns to store,
// or { error }.
function readAnswer(question, body) {
  const { question_type: kind, settings } = question;
  const empty = { text_value: null, numeric_value: null, option_ids: [], drawing_data: null };
  const answer = { ...empty, response_type: KINDS[kind] || 'text' };

  if (kind === 'draw' || kind === 'drag') {
    const data = kind === 'draw' ? readDrawing(body.drawing) : readPlaces(body.drawing, settings);
    if (!data) return { error: kind === 'draw' ? 'Draw something first' : 'Put a marker on the slide first' };
    return { ...answer, drawing_data: JSON.stringify(data) };
  }
  if (kind === 'number') {
    const value = decimal(body.numeric_value);
    return value === null ? { error: 'Type a number' } : { ...answer, numeric_value: value };
  }
  if (WITH_OPTIONS.includes(kind)) {
    const picked = [...new Set(Array.isArray(body.option_ids) ? body.option_ids : [])].filter(id => question.option_ids.includes(id));
    if (!picked.length) return { error: 'Choose an answer' };
    return { ...answer, option_ids: kind === 'poll' && settings?.multiple ? picked : picked.slice(0, 1) };
  }
  const text = typeof body.text_value === 'string' ? body.text_value.trim() : '';
  if (kind === 'exit_ticket') {
    const rating = decimal(body.numeric_value);
    if (!text || !(rating >= 1 && rating <= 4)) return { error: 'Choose how it went' };
    return { ...answer, text_value: text.slice(0, 400), numeric_value: Math.round(rating) };
  }
  if (!text) return { error: 'Type an answer' };
  return { ...answer, text_value: text.slice(0, settings?.max_chars || 500) };
}

const parseDrawing = text => { try { return text ? JSON.parse(text) : null; } catch { return null; } };

// The teacher's writing on a slide: the first `keep` items stay, and the rest is
// replaced. So one more line doesn't send the whole slide to every student again.
// Gives { added, items }, or null when the slide is full.
function addInk(items, keep, added) {
  const clean = readDrawing({ items: added })?.items || [];
  const next = [...items.slice(0, int(keep, 0, items.length)), ...clean];
  const numbers = next.reduce((n, item) => n + (item.p?.length || 0), 0);
  return next.length > MAX_ITEMS || numbers > MAX_NUMBERS ? null : { added: clean, items: next };
}

// What a student hears about their answer, where tries are limited. told: also when
// one try was all there was.
function resultOf(question, answer, maxTries, told) {
  const right = isRight(question, answer);
  const done = right || answer.tries >= maxTries;
  const { option_ids, text_value, numeric_value } = answer;
  return {
    tries: answer.tries, tried: [...(answer.tried || []), ...(done ? [] : [{ option_ids, text_value, numeric_value }])], done,
    ...((told || maxTries > 1) && { right, ...(done && { score: scoreOf(question, answer) }) }),
    worth: done ? null : worth(question, answer.tries + 1),
  };
}

module.exports = { resultOf, addInk, KINDS, WITH_OPTIONS, cleanSettings, cleanPoints, cleanTries, triesOf, worth, scoreOf, forStudents, isRight, rightAnswer, readAnswer, parseDrawing };
