// The answer to an unblock request, shown on the page the student is looking at.
// The server sends it with every heartbeat until Chrome says it was shown, so
// nothing is lost when no page can show it, such as a new tab or a locked screen.
import { apiFetch } from './api.js';

const TYPE = 'CG_UNBLOCK_ANSWERS';

export async function showUnblockAnswers(answers) {
  if (!Array.isArray(answers) || !answers.length) return;
  const { cg_locked: locked } = await chrome.storage.local.get('cg_locked');
  if (locked || await chrome.idle.queryState(60) === 'locked') return;

  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) return;
  // The block page is one of ours, so it hears messages to the whole extension.
  const message = { type: TYPE, tabId: tab.id, answers };
  const ours = tab.url?.startsWith(chrome.runtime.getURL('/blocked.html'));
  const reply = await (ours ? chrome.runtime.sendMessage(message) : chrome.tabs.sendMessage(tab.id, message)).catch(() => null);
  if (reply?.shown) await apiFetch('/unblock-requests/answers/seen', { method: 'POST', body: { ids: answers.map(a => a.id) } });
}

// Runs in the page, and on the block page. Stays until it's closed. In a shadow
// root, so the website's own styles don't change it.
export function drawUnblockAnswers(answers) {
  document.getElementById('cg-unblock-answers')?.remove();
  const host = document.createElement('div');
  host.id = 'cg-unblock-answers';
  host.style.cssText = 'all:initial;position:fixed;top:16px;right:16px;z-index:2147483646;max-width:calc(100vw - 32px)';
  const root = host.attachShadow({ mode: 'closed' });
  const add = (parent, tag, css, text) => {
    const el = document.createElement(tag);
    el.style.cssText = css;
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  };
  const box = add(root, 'div', 'box-sizing:border-box;width:360px;max-width:100%;max-height:80vh;overflow:auto;padding:16px;background:#fff;color:#1e293b;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.25);font:14px/1.5 system-ui,sans-serif');
  box.setAttribute('role', 'status');
  for (const answer of answers) {
    const yes = answer.status === 'approved';
    const item = add(box, 'div', `margin:0 0 12px;padding:0 0 0 12px;border-left:4px solid ${yes ? '#16a34a' : '#d97706'}`);
    add(item, 'div', 'font-weight:600;overflow-wrap:anywhere', answer.text);
    if (answer.message) add(item, 'div', 'margin-top:4px;white-space:pre-line;overflow-wrap:anywhere', answer.message);
    if (answer.open) {
      const link = add(item, 'a', 'display:inline-block;margin-top:6px;color:#1d4ed8;font-weight:600', 'Open the website');
      link.href = `https://${answer.domain}/`;
    }
  }
  const close = add(box, 'button', 'padding:6px 16px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#1e293b;font:600 13px system-ui,sans-serif;cursor:pointer', 'Close');
  close.addEventListener('click', () => host.remove());
  (document.body || document.documentElement).append(host);
}
