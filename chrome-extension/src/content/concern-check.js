// Checks what a student types on a website for signs of self-harm, when the school
// has turned that on. In every frame, because many editors are in one.
//
// Only what is typed or pasted while the page is open is checked, not what was
// there before. It is checked after a short pause, and at once when the text is
// about to disappear, such as when a message is sent or taken back. Nothing leaves
// the page unless it meets a rule. Passwords and numbers are never read.
import { addedPart, compile, findConcern, normalize } from '../lib/concernCheck.js';
import { siteFor } from '../lib/aiChatSites.js';

const PAUSE_MS = 1500;
const MAX_TEXT = 200_000;
const AGAIN_MS = 60_000;
const TEXT_TYPES = new Set(['text', 'search', 'url', 'email', '']);
const SECRET = /pass(?:word|code|phrase)?|pwd|one-time|otp|cc-|card.?num|cvv|cvc|ssn|\bpin\b/i;

let rules = [];
let aiChatsRecorded = false;
const secret = new WeakSet(); // once a password box, always one, also while it is shown
let fields = new WeakMap(); // element -> { checked, now, timer }
const open = new Set();     // those with something not yet checked
const sent = new Map();     // passage -> when

// Recorded chats are checked with the whole conversation (content/ai-chat.js).
const active = () => rules.length > 0 && !(aiChatsRecorded && siteFor(location.href));

function isSecret(field) {
  if (secret.has(field)) return true;
  const names = ['autocomplete', 'name', 'id', 'aria-label', 'placeholder'].map(a => field.getAttribute(a) || '').join(' ');
  if (field.type !== 'password' && !SECRET.test(names)) return false;
  secret.add(field);
  return true;
}

// A text box, or the paragraph someone is typing in.
function fieldOf(event) {
  const target = event.composedPath?.()[0] || event.target;
  if (!(target instanceof Element)) return null;
  if (target instanceof HTMLInputElement) return !isSecret(target) && TEXT_TYPES.has(target.type) ? target : null;
  if (target instanceof HTMLTextAreaElement) return isSecret(target) ? null : target;
  if (!target.isContentEditable) return null;
  const at = (target.getRootNode().getSelection?.() || getSelection())?.anchorNode;
  const near = at && target.contains(at) ? (at instanceof Element ? at : at.parentElement) : target;
  const block = near?.closest('p, div, li, h1, h2, h3, h4, blockquote, td, pre');
  return block && target.contains(block) ? block : target;
}

const textOf = (field) => (field.value ?? field.textContent ?? '').slice(0, MAX_TEXT);

function check(field) {
  const state = fields.get(field);
  open.delete(field);
  if (!state) return;
  clearTimeout(state.timer);
  const before = normalize(state.checked);
  const after = normalize(state.now);
  state.checked = state.now;
  const added = addedPart(before, after);
  const found = added && findConcern(rules, after, 'typed', added);
  if (!found) return;
  const last = sent.get(found.text);
  if (last && Date.now() - last < AGAIN_MS) return;
  sent.set(found.text, Date.now());
  if (sent.size > 50) sent.delete(sent.keys().next().value);
  try {
    chrome.runtime.sendMessage({ type: 'CG_CONCERN', source: 'typed', text: found.text }).catch(() => {});
  } catch { rules = []; } // the extension was updated under this page
}

// What was there before someone typed.
function before(event) {
  if (!active() || !event.isTrusted) return;
  const field = fieldOf(event);
  if (field && !fields.has(field)) { const text = textOf(field); fields.set(field, { checked: text, now: text }); }
}

function typed(event) {
  if (!active() || !event.isTrusted) return;
  const field = fieldOf(event);
  if (!field) return;
  const text = textOf(field);
  let state = fields.get(field);
  // Moving around in text that was there already
  if (!state && event.type === 'keyup') { fields.set(field, { checked: text, now: text }); return; }
  // A paragraph that is new: everything in it was typed or pasted.
  if (!state) fields.set(field, state = { checked: '', now: '' });
  if (text === state.now) return;
  // Getting shorter: look at what is being taken away first.
  if (text.length < state.now.length && open.has(field)) check(field);
  state.now = text;
  open.add(field);
  clearTimeout(state.timer);
  state.timer = setTimeout(check, PAUSE_MS, field);
}

const checkAll = () => { for (const field of [...open]) check(field); };

addEventListener('focusin', (e) => { const t = e.composedPath?.()[0]; if (t instanceof HTMLInputElement) isSecret(t); }, true);
addEventListener('beforeinput', before, true);
addEventListener('input', typed, true);
addEventListener('keyup', typed, true); // for editors that keep the input event to themselves
addEventListener('focusout', checkAll, true);
addEventListener('pagehide', checkAll);
addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') checkAll(); });

const use = (saved) => { rules = compile(saved); if (!rules.length) { fields = new WeakMap(); open.clear(); } };
chrome.storage.local.get(['cg_concern', 'cg_ai_chat']).then((saved) => {
  aiChatsRecorded = saved.cg_ai_chat === true;
  use(saved.cg_concern);
}).catch(() => {});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.cg_concern) use(changes.cg_concern.newValue);
  if (changes.cg_ai_chat) aiChatsRecorded = changes.cg_ai_chat.newValue === true;
});
