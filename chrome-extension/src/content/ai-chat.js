// Reads AI chats on the sites in lib/aiChatSites.js, for students and staff,
// when the school has turned recording on. Off until the server says so: the
// answer arrives with each heartbeat and is kept in cg_ai_chat.
//
// Only what is sent while this page is open is read. Chats already on the
// page, and anything typed but not sent, are left alone.
import { siteFor, chatId, readReply, replyElements } from '../lib/aiChatSites.js';

const POLL_MS        = 1000;
const SETTLED_MS     = 3000;             // a reply this long without changing is finished
const NO_REPLY_MS    = 2 * 60 * 1000;
const STOP_WATCH_MS  = 10 * 60 * 1000;
const MAX_TEXT       = 20_000;
const BOX = 'textarea, [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"]';

let enabled   = false;
let lastBox   = null;   // the box last typed in
let pending   = null;   // what may have just been sent, until the box empties
let watching  = null;   // the turn whose reply is being read
let chatKey   = crypto.randomUUID();
let chatKeyId = null;   // the site's id for chatKey

const boxText = (box) => (box?.value ?? box?.innerText ?? '').trim();

// Search fields, sign-in forms and dialogs aren't the chat.
function boxFrom(event) {
  const target = event.composedPath?.()[0] || event.target;
  const box = target instanceof Element ? target.closest(BOX) : null;
  return box && !box.closest('[role="dialog"], dialog, [role="search"]') ? box : null;
}

// ---------------------------------------------------------------------------
// Noticing that something was sent: Enter or a button by the box, and then the
// text is gone from the box.
// ---------------------------------------------------------------------------
function maybeSent(text) {
  const site = enabled && siteFor(location.href);
  if (!site || !text) return;
  const before = new WeakSet(replyElements(site, document));
  const attempt = { until: Date.now() + 3000 };
  pending = attempt;
  const check = () => {
    if (pending !== attempt) return;
    const stillThere = [...document.querySelectorAll(BOX)].some(box => boxText(box).includes(text));
    if (!stillThere) { pending = null; sent(site, text, before); }
    else if (Date.now() < attempt.until) setTimeout(check, 50);
  };
  setTimeout(check, 50);
}

addEventListener('input', (e) => { lastBox = boxFrom(e) || lastBox; }, true);

addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  const box = boxFrom(e);
  if (box) { lastBox = box; maybeSent(boxText(box)); }
}, true);

addEventListener('click', (e) => {
  const button = e.target instanceof Element && e.target.closest('button, [role="button"], [type="submit"]');
  if (!button || !lastBox?.isConnected || lastBox.contains(button)) return;
  if (/\b(cancel|close|discard)\b/i.test(`${button.getAttribute('aria-label') || ''} ${button.textContent}`)) return;
  // A button that belongs to the box, not "New chat" in the side menu, which
  // also empties it
  let around = lastBox;
  while (around && !around.contains(button)) around = around.parentElement;
  if (!around || around.getBoundingClientRect().height > innerHeight * 0.6) return;
  maybeSent(boxText(lastBox));
}, true);

// ---------------------------------------------------------------------------
// One turn: the prompt goes out at once, the reply follows as it's written
// ---------------------------------------------------------------------------
function sent(site, prompt, before = new WeakSet()) {
  finishWatching();
  showNotice();
  const id = chatId(site, location.href);
  if (id !== chatKeyId) { chatKey = crypto.randomUUID(); chatKeyId = id; }

  const now = Date.now();
  watching = {
    site, prompt: prompt.slice(0, MAX_TEXT), before, startedAt: now, changedAt: now,
    answers: [], text: null, sentText: null, missing: false,
    turn: { service: site.service, conversation_key: chatKey, external_id: id, turn_id: crypto.randomUUID() },
  };
  send(watching);
  watching.timer = setInterval(watch, POLL_MS, watching);
}

function watch(w) {
  if (!enabled) return stop(w);
  const now = Date.now();
  const text = readReply(w.site, document, w.prompt, w.before);

  // A new chat gets its address a moment after the first message.
  if (!w.turn.external_id && (text || now - w.startedAt < 10_000)) {
    const id = chatId(w.site, location.href);
    if (id) { w.turn.external_id = chatKeyId = id; send(w); }
  }
  if (!w.site.assistant) { if (now - w.startedAt > 10_000) stop(w); return; }

  if (text && text !== w.text) { w.text = text; w.changedAt = now; }
  else if (w.text && w.text !== w.sentText && now - w.changedAt >= SETTLED_MS) sendReply(w, 'done');
  else if (!w.text && !w.missing && now - w.startedAt > NO_REPLY_MS) { w.missing = true; send(w, 'missing'); }
  if (now - w.changedAt > STOP_WATCH_MS) stop(w);
}

function sendReply(w, state) {
  // Asking for another answer replaces the first on the page. Keep both.
  const start = (t) => t.slice(0, 40);
  if (w.sentText && start(w.sentText) === start(w.text)) w.answers.pop();
  w.answers.push(w.text);
  w.sentText = w.text;
  send(w, state);
}

function send(w, reply_state = w.sentText ? 'done' : 'waiting') {
  const reply = w.answers.join('\n\n[Another answer]\n\n').slice(0, MAX_TEXT) || null;
  try {
    chrome.runtime.sendMessage({ type: 'CG_AI_CHAT', turn: { ...w.turn, prompt: w.prompt, reply, reply_state } }).catch(() => {});
  } catch { enabled = false; } // the extension was updated under this page
}

function stop(w) {
  clearInterval(w.timer);
  if (watching === w) watching = null;
}

// Moving on before the reply settled: keep what there is of it.
function finishWatching() {
  if (!watching) return;
  if (watching.text && watching.text !== watching.sentText) sendReply(watching, 'done');
  stop(watching);
}
addEventListener('pagehide', finishWatching);

// ---------------------------------------------------------------------------
// Turning on and off, and telling the person
// ---------------------------------------------------------------------------
// Some links ask a question straight away. Once per address, so a reload or
// the Back button doesn't record it again.
function fromAddress() {
  const site = siteFor(location.href);
  const prompt = site?.urlPrompt && new URL(location.href).searchParams.get(site.urlPrompt)?.trim();
  if (!prompt || sessionStorage.getItem('cg_ai_asked') === prompt) return;
  sessionStorage.setItem('cg_ai_asked', prompt);
  sent(site, prompt);
}

function showNotice() {
  if (sessionStorage.getItem('cg_ai_notice')) return;
  sessionStorage.setItem('cg_ai_notice', '1');
  const bar = document.createElement('div');
  bar.id = 'cg-ai-notice';
  bar.setAttribute('role', 'status');
  bar.style.cssText = 'position:fixed;bottom:12px;left:12px;z-index:2147483646;max-width:320px;padding:10px 12px;' +
    'background:#0f172a;color:#fff;font:13px/1.4 system-ui,sans-serif;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.3)';
  bar.textContent = 'Your school records AI chats in this browser and may review them.';
  document.documentElement.appendChild(bar);
  setTimeout(() => bar.remove(), 10_000);
}

function setEnabled(on) {
  if (on === enabled) return;
  enabled = on;
  if (!on) { if (watching) stop(watching); return; }
  const start = () => { if (siteFor(location.href)) { showNotice(); fromAddress(); } };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}

chrome.storage.local.get('cg_ai_chat').then(({ cg_ai_chat }) => setEnabled(cg_ai_chat === true)).catch(() => {});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.cg_ai_chat) setEnabled(changes.cg_ai_chat.newValue === true);
});
