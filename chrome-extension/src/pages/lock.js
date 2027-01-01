// What a student sees while a teacher has locked their screen. It is a page of
// the extension in a frame (see content-script.js), so that the website under
// it can't read the code a staff member types.
import { lockText } from '../lib/lockText.js';

const el = (id) => document.getElementById(id);
const code = el('code'), result = el('result'), button = el('teacher');

const show = (lock) => {
  if (!lock) return;
  for (const [id, text] of Object.entries(lockText(lock))) el(id).textContent = text;
  window.parent.postMessage('cg-cover-ready', '*');
};
chrome.storage.local.get('cg_locked', (data) => show(data.cg_locked));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.cg_locked) show(changes.cg_locked.newValue);
});

const say = (text, wrong = false) => {
  result.hidden = false;
  result.textContent = text;
  result.className = wrong ? 'wrong' : '';
};

el('override').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (code.hidden || !code.value.trim()) {
    code.hidden = false;
    code.focus();
    say('Type your override code, then press Return.');
    return;
  }
  button.disabled = true;
  say('Checking…');
  const typed = code.value;
  code.value = '';
  const answer = await chrome.runtime.sendMessage({ type: 'CG_TEACHER_OVERRIDE', code: typed }).catch(() => null);
  button.disabled = false;
  // When it's right, this page goes away.
  if (!answer?.ok) say(answer?.error || 'ClassGuard didn\'t answer. Try again.', true);
  code.focus();
});
