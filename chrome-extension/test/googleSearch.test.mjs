// Unit tests for the SafeSearch / Google AI / Lens URL logic (no browser).
// Run: npm test (node --test)
import test   from 'node:test';
import assert from 'node:assert/strict';
import { fixSearchUrl, buildSearchRules } from '../src/lib/googleSearch.js';

const G = 'https://www.google.com/search?q=volcano';
const ALL = { safe_search: true, block_ai_overviews: true, block_ai_mode: true, block_google_lens: true };
const LENS = '/blocked.html?reason=google-lens';

const cases = [
  // [name, policy, url, expected]
  ['no switches on',               {},                           `${G}&udm=50`, null],
  ['no policy',                    null,                         G, null],
  ['safe search added',            { safe_search: true },        G, `${G}&safe=active`],
  ['safe=off replaced',            { safe_search: true },        `${G}&safe=off`, `${G}&safe=active`],
  ['repeated safe collapsed',      { safe_search: true },        `${G}&safe=active&safe=off`, `${G}&safe=active`],
  ['bing web',                     { safe_search: true },        'https://www.bing.com/search?q=a', 'https://www.bing.com/search?q=a&adlt=strict'],
  ['bing images',                  { safe_search: true },        'https://www.bing.com/images/search?q=a&adlt=off', 'https://www.bing.com/images/search?q=a&adlt=strict'],
  ['bing home untouched',          { safe_search: true },        'https://www.bing.com/', null],
  ['lookalike host untouched',     { safe_search: true },        'https://notbing.com/search?q=a', null],
  ['other google site untouched',  ALL,                          'https://docs.google.com/search?q=a', null],
  ['google country site',          { safe_search: true },        'https://www.google.co.uk/search?q=a', 'https://www.google.co.uk/search?q=a&safe=active'],
  ['overview: default view',       { block_ai_overviews: true }, G, `${G}&udm=14`],
  ['overview: images kept',        { block_ai_overviews: true }, `${G}&udm=2`, null],
  ['overview: old image tab kept', { block_ai_overviews: true }, `${G}&tbm=isch`, null],
  ['overview: dead tbm value',     { block_ai_overviews: true }, `${G}&tbm=app`, `${G}&tbm=app&udm=14`],
  ['overview: made-up view',       { block_ai_overviews: true }, `${G}&udm=999`, `${G}&udm=14`],
  ['overview: AI Mode left alone', { block_ai_overviews: true }, `${G}&udm=50`, null],
  ['overview: Lens with text',     { block_ai_overviews: true }, `${G}&udm=24&vsrid=x`, `${G}&udm=26&vsrid=x`],
  ['AI Mode',                      { block_ai_mode: true },      `${G}&udm=50`, `${G}&udm=14`],
  ['AI Mode, encoded',             { block_ai_mode: true },      `${G}&udm=%350`, `${G}&udm=14`],
  ['AI Mode, hidden behind images', { block_ai_mode: true },     `${G}&udm=2&udm=50`, `${G}&udm=14`],
  ['AI Mode short address',        { block_ai_mode: true },      'https://google.com/ai?q=a', 'https://www.google.com/'],
  ['AI Mode leaves search alone',  { block_ai_mode: true },      G, null],
  ['Lens results',                 { block_google_lens: true },  `${G}&udm=26`, LENS],
  ['Lens by vsrid',                { block_google_lens: true },  `${G}&vsrid=abc`, LENS],
  ['Lens site',                    { block_google_lens: true },  'https://lens.google.com/uploadbyurl?url=x', LENS],
  ['Lens leaves images alone',     { block_google_lens: true },  `${G}&udm=2`, null],
];
for (const [name, policy, url, expected] of cases) {
  test(name, () => assert.equal(fixSearchUrl(url, policy), expected));
}

test('a fixed URL is never fixed again', () => {
  for (const [, policy, url] of cases) {
    const fixed = fixSearchUrl(url, policy);
    if (fixed?.startsWith('http')) assert.equal(fixSearchUrl(fixed, policy), null, fixed);
  }
});

test('rules: none without switches, unique ids in the reserved range with all on', () => {
  assert.deepEqual(buildSearchRules({}), []);
  const ids = [ALL, { ...ALL, block_google_lens: false }].map(p => buildSearchRules(p).map(r => r.id));
  for (const list of ids) {
    assert.equal(new Set(list).size, list.length);
    assert.ok(list.every(id => id > 3000 && id < 3010));
  }
});

test('overview rule matches exactly the searches with no udm/tbm', () => {
  const re = new RegExp(buildSearchRules({ block_ai_overviews: true })[0].condition.regexFilter);
  const S = 'https://www.google.com/search?';
  for (const s of ['q=a', 'q=udm=2', 'q=a&&hl=en', 'um=1&q=a', 'tbs=li:1&q=a', 'udx=1&q=a', 'q=']) assert.ok(re.test(S + s), s);
  for (const s of ['q=a&udm=2', 'udm=14&q=a', 'tbm=isch&q=a', 'q=a&&tbm=nws']) assert.ok(!re.test(S + s), s);
});
