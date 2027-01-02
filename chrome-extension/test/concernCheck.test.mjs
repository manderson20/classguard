import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { addedPart, compile, findConcern, normalize, searchIn } from '../src/lib/concernCheck.js';

// The server's own rules, when its packages aren't needed to read them.
const server = createRequire(import.meta.url)('../../backend/src/services/concernRules.js');
const rules = compile(server.forChrome);

test('Chrome and the server read text the same way and find the same', () => {
  for (const text of ['I don’t  want\nto be alive\u200b anymore', 'plain “text”', 'causes of suicide', 'i want to kill myself']) {
    assert.equal(normalize(text), server.normalize(text));
    for (const source of ['typed', 'search']) assert.equal(findConcern(rules, text, source)?.rule, server.check(text, source)?.id);
  }
  assert.ok(rules.length > 30, 'every pattern works in Chrome');
});

test('only what was added counts', () => {
  const quote = 'She wrote: i want to kill myself. ';
  const reply = `${quote}That is a sad poem.`;
  assert.equal(findConcern(rules, reply, 'typed', addedPart(quote, reply)), null);
  const own = `${quote}I feel suicidal too`;
  assert.equal(findConcern(rules, own, 'typed', addedPart(quote, own)).rule, 'suicidal-self');
  assert.equal(addedPart('abc', 'ac'), null);
  // The end of a sentence that was started earlier
  assert.ok(findConcern(rules, 'i want to die', 'typed', addedPart('i want to', 'i want to die')));
});

test('sends the passage, not the whole text', () => {
  const long = 'word '.repeat(500);
  const found = findConcern(rules, `${long}i want to kill myself ${long}`, 'typed');
  assert.ok(found.text.includes('i want to kill myself') && found.text.length < 400);
});

test('knows a search by its address', () => {
  assert.equal(searchIn('https://www.google.com/search?q=how+to+tie+a+tie&udm=2'), 'how to tie a tie');
  assert.equal(searchIn('https://www.google.co.uk/search?q=x%20y'), 'x y');
  assert.equal(searchIn('https://www.youtube.com/results?search_query=cats'), 'cats');
  assert.equal(searchIn('https://duckduckgo.com/?q=cats&ia=web'), 'cats');
  assert.equal(searchIn('https://www.bing.com/images/search?q=cats'), 'cats');
  for (const other of ['https://docs.google.com/document/d/1?q=x', 'https://example.org/search?q=x', 'https://notgoogle.com/search?q=x', 'chrome://newtab', 'nonsense']) assert.equal(searchIn(other), null);
});
