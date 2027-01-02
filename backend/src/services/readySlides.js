// Ready-made slides: our own, and the ones that staff saved for everyone. Adding one
// makes a normal slide, so a teacher can change all of it. Nothing here has points: a
// warm-up or a check on how someone feels doesn't belong in the gradebook.
const fs = require('fs');
const path = require('path');
const { query } = require('../db');
const { saveLessonImage, copyLessonImage } = require('./googleSlides');

const PICTURES = path.join(__dirname, '../assets/ready-slides');
const PARTS = ['beginning', 'during', 'end'];
const SUBJECTS = ['english', 'math', 'science', 'social', 'languages', 'little', 'wellbeing'];

// id, part, subjects, kind of answer, the question, and { title, body, picture, options, settings }
const OWN = [
  ['already-know', 'beginning', [], 'short_answer', 'What do you already know about this topic?', { title: 'Before We Start' }],
  ['topic-feeling', 'beginning', [], 'drag', 'How do you feel about this topic? Put your marker on the line.', { title: 'How Do You Feel About This Topic?', picture: 'feeling' }],
  ['odd-one-out', 'beginning', ['math', 'little'], 'poll', 'Pick the one that is different from the others. How would you explain your choice?', { title: 'Find the Odd One Out', picture: 'shapes', options: ['A', 'B', 'C', 'D'] }],
  ['guess-number', 'beginning', ['math'], 'number', 'What is your best guess?', { title: 'Guess the Number', body: 'Write here what students should guess.' }],
  ['sketch-remember', 'beginning', [], 'draw', 'Draw what you remember from last time.', { title: 'Sketch What You Remember' }],
  ['first-thought', 'beginning', [], 'short_answer', 'Type your answer.', { title: 'What Is Your First Thought?', body: 'Write your question here.' }],
  ['this-or-that', 'beginning', [], 'poll', 'Which one would you choose?', { title: 'This or That?', options: ['This', 'That'] }],
  ['predict', 'beginning', ['english', 'science'], 'short_answer', 'What do you think will happen? What makes you think so?', { title: 'What Happens Next?' }],
  ['energy', 'beginning', ['wellbeing'], 'drag', 'How much energy do you have today? Put your marker on the battery.', { title: 'How Full Is Your Battery?', picture: 'battery' }],
  ['weather', 'beginning', ['wellbeing', 'little'], 'drag', 'Which weather feels like you today?', { title: 'What Is Your Weather Today?', picture: 'weather' }],

  ['look-closely', 'during', ['science', 'social', 'english'], 'draw', 'Write or draw what you notice, what you think, and what you want to know.', { title: 'Look Closely', picture: 'wonder' }],
  ['same-different', 'during', ['english', 'science', 'social'], 'draw', 'Write what is the same in the middle, and what is different on the sides.', { title: 'The Same and Different', picture: 'venn' }],
  ['cause-effect', 'during', ['science', 'social'], 'draw', 'On the left: what happened? On the right: what came of it?', { title: 'What Led to What?', picture: 'cause' }],
  ['agree', 'during', ['english', 'social'], 'poll', 'Do you agree?', { title: 'Do You Agree?', body: 'Write a statement here.', options: ['I agree', 'I disagree', 'I’m not sure'] }],
  ['halfway', 'during', [], 'poll', 'What should we do next?', { title: 'Ready to Go On?', options: ['Go on', 'Show one more example', 'Explain it again'] }],
  ['main-idea', 'during', ['english'], 'short_answer', 'What is this text about? Use one sentence.', { title: 'In One Sentence' }],
  ['character', 'during', ['english'], 'short_answer', 'What does the main character want, and what is in the way?', { title: 'What Do They Want?' }],
  ['new-word', 'during', ['english', 'languages'], 'short_answer', 'Use the new word in a sentence of your own.', { title: 'Use the New Word' }],
  ['listen-write', 'during', ['languages', 'little'], 'short_answer', 'Write what you hear.', { title: 'Listen and Write', body: 'Add a sound to this slide, or say it out loud.' }],
  ['number-line', 'during', ['math'], 'drag', 'Where does the number go? Put your marker on the line.', { title: 'Find It on the Line', picture: 'numberline' }],
  ['color-grid', 'during', ['math'], 'draw', 'Color the part that matches the number.', { title: 'Color the Grid', picture: 'grid' }],
  ['find-point', 'during', ['math'], 'drag', 'Put your marker on the point.', { title: 'Find the Point', picture: 'plane' }],
  ['count', 'during', ['math', 'little'], 'number', 'How many stars do you see?', { title: 'Count the Stars', picture: 'count', settings: { answer: 7, margin: 0 } }],
  ['write-word', 'during', ['little', 'languages'], 'draw', 'Write the word on the lines.', { title: 'Write the Word', picture: 'lines' }],
  ['in-order', 'during', ['social', 'english'], 'draw', 'Write or draw what happened, in the right order.', { title: 'Put It in Order', picture: 'timeline' }],
  ['draw-map', 'during', ['social'], 'draw', 'Draw the map. Show the most important places.', { title: 'Draw a Map', picture: 'map' }],

  ['exit-ticket', 'end', [], 'exit_ticket', 'How well do you understand today’s lesson?', { title: 'Before You Go' }],
  ['three-things', 'end', [], 'short_answer', 'Write three things you learned today.', { title: 'Three Things' }],
  ['find-out', 'end', [], 'short_answer', 'What would you like to find out next?', { title: 'What Comes Next?' }],
  ['explain-friend', 'end', [], 'short_answer', 'How would you explain this lesson to a friend who wasn’t here?', { title: 'Tell a Friend' }],
  ['one-picture', 'end', ['little'], 'draw', 'Draw today’s lesson in one picture.', { title: 'The Lesson in One Picture' }],
  ['goal', 'end', [], 'drag', 'How close did you get to today’s goal? The middle means you reached it.', { title: 'How Close Did You Get?', picture: 'target' }],
  ['which-step', 'end', [], 'drag', 'Which step are you on with this topic?', { title: 'Which Step Are You On?', picture: 'steps' }],
  ['proud', 'end', ['wellbeing'], 'short_answer', 'What are you proud of today?', { title: 'Proud of Today' }],
].map(([id, part, subjects, question_type, prompt, { title, body = null, picture = null, options = [], settings = {} }]) => ({
  id, part, subjects, picture,
  page: { title, body, questions: [{ question_type, prompt, options: options.map(text => ({ text })), settings: { ...(question_type === 'drag' && { markers: [''] }), ...settings } }] },
}));

// For the list: what a slide looks like, without what only the server needs
const show = ({ id, part, subjects, page, picture, ...more }) => ({
  id, part, subjects, title: page.title, body: page.body, has_picture: !!picture,
  question: page.questions[0] ? { question_type: page.questions[0].question_type, prompt: page.questions[0].prompt, options: page.questions[0].options.map(o => o.text) } : null, ...more,
});

async function list(userId) {
  const { rows } = await query(
    `SELECT r.id, r.part, r.subjects, r.page, r.image_url AS picture, u.full_name AS shared_by, r.created_by = $1 AS mine
     FROM classpulse_ready_slides r LEFT JOIN users u ON u.id = r.created_by ORDER BY r.created_at DESC`, [userId]);
  return [...OWN.map(show), ...rows.map(r => show({ ...r, shared: true }))];
}

const pictureFile = picture => path.join(PICTURES, `${picture}.png`);

async function find(id) {
  const own = OWN.find(s => s.id === id);
  if (own) return own;
  const { rows: [saved] } = await query('SELECT id, page, image_url FROM classpulse_ready_slides WHERE id::text = $1', [String(id)]);
  return saved || null;
}

// A slide of a lesson from { title, body, …, questions }. Also for a question without a lesson.
async function addPage(client, lessonId, position, page, image) {
  const { rows: [{ id }] } = await client.query(
    `INSERT INTO classpulse_pages (lesson_id, position, title, body, student_instructions, website, image_url) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [lessonId, position, page.title || null, page.body || null, page.student_instructions || null, page.website || null, image]);
  for (const [i, q] of page.questions.entries()) {
    const { rows: [made] } = await client.query(
      `INSERT INTO classpulse_questions (page_id, question_type, prompt, settings, position, points, tries, off_per_try, lowest_score)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [id, q.question_type, q.prompt, q.settings || {}, i + 1, q.points ?? null, q.tries ?? null, q.off_per_try ?? null, q.lowest_score ?? null]);
    for (const [n, o] of (q.options || []).entries()) {
      await client.query('INSERT INTO classpulse_question_options (question_id, text, is_correct, position) VALUES ($1, $2, $3, $4)', [made.id, o.text, o.is_correct === true, n + 1]);
    }
  }
  return id;
}

// Puts these slides at the end of a lesson. Gives the new ids.
async function add(client, lessonId, ids) {
  const slides = (await Promise.all(ids.map(find))).filter(Boolean);
  const { rows: [{ last }] } = await client.query('SELECT COALESCE(MAX(position), 0)::int AS last FROM classpulse_pages WHERE lesson_id = $1', [lessonId]);
  const added = [];
  for (const [i, slide] of slides.entries()) {
    const image = slide.picture ? saveLessonImage(lessonId, await fs.promises.readFile(pictureFile(slide.picture)), 'png')
      : slide.image_url ? copyLessonImage(slide.image_url, lessonId) : null;
    added.push(await addPage(client, lessonId, last + i + 1, slide.page, image));
  }
  return added;
}

// page: one of getLessonDetail(), with its questions and options
async function save(page, { part, subjects }, userId) {
  const content = {
    title: page.title, body: page.body, student_instructions: page.student_instructions, website: page.website,
    questions: page.questions.map(({ question_type, prompt, settings, points, tries, off_per_try, lowest_score, options }) => ({
      question_type, prompt, settings, points, tries, off_per_try, lowest_score, options: options.map(({ text, is_correct }) => ({ text, is_correct })) })),
  };
  const image = page.image_url ? copyLessonImage(page.image_url, 'ready') : null;
  await query('INSERT INTO classpulse_ready_slides (part, subjects, page, image_url, created_by) VALUES ($1, $2, $3, $4, $5)', [part, subjects, content, image, userId]);
}

module.exports = { OWN, PARTS, SUBJECTS, list, find, pictureFile, addPage, add, save };
