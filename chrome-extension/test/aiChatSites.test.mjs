import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SITES, siteFor, chatId } from '../src/lib/aiChatSites.js';

const manifest = JSON.parse(readFileSync(new URL('../src/manifest.json', import.meta.url)));

test('the manifest loads the reader on exactly the sites it knows', () => {
  const { matches } = manifest.content_scripts.find(c => c.js.includes('ai-chat.bundle.js'));
  assert.deepEqual(matches.toSorted(), SITES.flatMap(s => s.hosts.map(h => `https://${h}/*`)).toSorted());
});

test('the server knows every service, and which ones have replies', () => {
  const server = readFileSync(new URL('../../backend/src/services/aiChats.js', import.meta.url), 'utf8');
  for (const { service, assistant } of SITES) {
    assert.match(server, new RegExp(`\\b${service}: +\\{ label: '[^']+', +replies: ${!!assistant} `), service);
  }
});

test('ordinary Google and Bing searches are not chats', () => {
  assert.equal(siteFor('https://www.google.com/search?q=zebra'), null);
  assert.equal(siteFor('https://www.google.com/search?udm=50&q=zebra').service, 'google_ai');
  assert.equal(siteFor('https://www.bing.com/search?q=zebra'), null);
  assert.equal(siteFor('https://www.bing.com/copilotsearch?q=zebra').service, 'copilot');
  assert.equal(siteFor('https://example.com/'), null);
});

test("finds the site's own chat id", () => {
  const id = (href) => chatId(siteFor(href), href);
  assert.equal(id('https://chatgpt.com/'), null);
  assert.equal(id('https://chatgpt.com/g/g-abc-helper/c/68a1-f0'), '68a1-f0');
  assert.equal(id('https://claude.ai/new'), null);
  assert.equal(id('https://claude.ai/chat/1b2c-3d'), '1b2c-3d');
  assert.equal(id('https://gemini.google.com/app/9f8e7d'), '9f8e7d');
});
