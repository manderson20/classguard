// The note in the corner of a page where a picture was blurred, with a way to
// ask for the site's pictures to be shown. Someone at school decides.
const STYLE = `
  .box { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; width: 300px; box-sizing: border-box; padding: 14px 16px;
         background: #fff; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 10px; box-shadow: 0 4px 16px rgb(0 0 0 / .18);
         font: 14px/1.45 system-ui, sans-serif; text-align: left; }
  p, label { margin: 0 0 10px; display: block; }
  textarea { width: 100%; box-sizing: border-box; height: 64px; margin: 4px 0 0; padding: 6px 8px; resize: none; font: inherit;
             color: inherit; background: #fff; border: 1px solid #94a3b8; border-radius: 6px; }
  .row { display: flex; gap: 8px; }
  button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #cbd5e1; background: #fff; color: #0f172a; cursor: pointer; }
  button.main { background: #1d4ed8; border-color: #1d4ed8; color: #fff; }
  button:disabled { opacity: .5; cursor: default; }
  :focus-visible { outline: 2px solid #1d4ed8; outline-offset: 2px; }`;

let host = null;
let closed = false; // once per page

function el(tag, text, props = {}) {
  return Object.assign(document.createElement(tag), { textContent: text }, props);
}

export function removeOffer() {
  host?.remove();
  host = null;
}

export function offerToAsk() {
  if (host || closed) return;
  host = document.createElement('div');
  const root = host.attachShadow({ mode: 'closed' });
  const box = el('div', '', { className: 'box' });
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', 'ClassGuard');
  // Not a <style> element, which a page's own security rules could refuse.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLE);
  root.adoptedStyleSheets = [sheet];
  root.append(box);

  // Only real clicks count, so a page can't ask for the student.
  const button = (label, onClick, main) => {
    const b = el('button', label, { type: 'button', className: main ? 'main' : '' });
    b.addEventListener('click', e => { if (e.isTrusted) onClick(b); });
    return b;
  };
  const close = button('Close', () => { closed = true; removeOffer(); });
  const row = (...items) => { const r = el('div', '', { className: 'row' }); r.append(...items); return r; };

  const showForm = () => {
    const label  = el('label', 'What do you need the pictures on this site for?');
    const reason = el('textarea', '', { maxLength: 500 });
    const status = el('p', '');
    status.setAttribute('role', 'status');
    status.hidden = true;
    const say = (text) => { status.textContent = text; status.hidden = false; };
    label.append(reason);
    const send = button('Send', async () => {
      if (!reason.value.trim()) { say('Write a reason first.'); reason.focus(); return; }
      send.disabled = true;
      const answer = await chrome.runtime.sendMessage({ type: 'CG_ASK_PICTURES', reason: reason.value.trim() }).catch(() => null);
      if (answer?.ok || answer?.asked) {
        say(answer.ok ? 'Sent. If it’s approved, the pictures will show here.' : 'You already asked for this site. It’s still waiting for an answer.');
        box.replaceChildren(status, row(close));
        return;
      }
      say('That didn’t send. Try again in a minute.');
      send.disabled = false;
    }, true);
    // Keeps the page's own keyboard shortcuts from reacting to typing.
    for (const type of ['keydown', 'keypress', 'keyup']) reason.addEventListener(type, e => e.stopPropagation());
    box.replaceChildren(label, status, row(send, close));
    reason.focus();
  };

  box.append(el('p', 'ClassGuard blurred a picture on this page.'), row(button('I need it for class', showForm, true), close));
  document.documentElement.append(host);
}
