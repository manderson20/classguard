// How to read each AI website. Only used while the server says AI chats are
// recorded for this person (see content/ai-chat.js).
//
// What the person sends is read from the box they type in, which works on any
// chat site. Replies need to know how the site marks up its messages, so they
// are only read where `user` and `assistant` are given. Those match attributes
// and element names the sites use for themselves, not styling classes, which
// change every few weeks. When a site does change, replies stop and ClassGuard
// says so under AI Chats.
//
// Adding a site: add it here, in SERVICES in backend/src/services/aiChats.js,
// and in the ai-chat entry of manifest.json.
export const SITES = [
  {
    service: 'chatgpt',
    hosts: ['chatgpt.com', 'chat.openai.com'],
    id: /\/c\/([\w-]+)/,
    urlPrompt: 'q', // chatgpt.com/?q=... sends itself
    user: '[data-message-author-role="user"]',
    assistant: '[data-message-author-role="assistant"]',
  },
  {
    service: 'gemini',
    hosts: ['gemini.google.com'],
    id: /\/(?:app|gem\/[\w-]+)\/([\w-]+)/,
    user: 'user-query',
    assistant: 'model-response message-content',
  },
  {
    service: 'claude',
    hosts: ['claude.ai'],
    id: /\/chat\/([\w-]+)/,
    user: '[data-testid="user-message"]',
    assistant: '.font-claude-response, .font-claude-message',
  },
  {
    service: 'google_ai',
    hosts: ['www.google.com'],
    // The rest of Google Search is not a chat
    when: (url) => url.searchParams.get('udm') === '50' || url.pathname === '/ai',
    urlPrompt: 'q',
  },
  {
    service: 'copilot',
    hosts: ['copilot.microsoft.com'],
    id: /\/chats\/([\w-]+)/,
    urlPrompt: 'q',
  },
  {
    service: 'copilot',
    hosts: ['www.bing.com'],
    when: (url) => /^\/(?:chat|copilotsearch)\b/.test(url.pathname),
    urlPrompt: 'q',
  },
  { service: 'grok', hosts: ['grok.com'], id: /\/(?:c|chat)\/([\w-]+)/, urlPrompt: 'q' },
];

export function siteFor(href) {
  const url = new URL(href);
  return SITES.find(s => s.hosts.includes(url.hostname) && (!s.when || s.when(url))) || null;
}

export const chatId = (site, href) => (site.id && new URL(href).pathname.match(site.id)?.[1]) || null;

// Letters and digits only: sites reformat what was typed when they show it.
export const squash = (text) => (text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const outermost = (els) => els.filter(el => !els.some(other => other !== el && other.contains(el)));
const all = (root, selector) => outermost([...root.querySelectorAll(selector)]);
const isAfter = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

export const replyElements = (site, root) => (site.assistant ? all(root, site.assistant) : []);

// The reply to `prompt`, or null while there isn't one. `before` holds the
// replies that were on the page when it was sent, so older chat text, from
// before recording or typed at home, is never picked up.
export function readReply(site, root, prompt, before) {
  if (!site.assistant) return null;
  const last = all(root, site.user).at(-1);
  if (last && !squash(last.innerText).includes(squash(prompt).slice(0, 200))) return null;
  const text = replyElements(site, root)
    .filter(el => !before.has(el) && (!last || isAfter(last, el)))
    .map(el => el.innerText.trim()).filter(Boolean).join('\n\n');
  return text || null;
}
