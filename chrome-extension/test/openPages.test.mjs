// Whether a page that is already open is still allowed (no browser).
import test   from 'node:test';
import assert from 'node:assert/strict';

globalThis.chrome = { runtime: { id: 'abcdefghijklmnopabcdefghijklmnop' } };
const { buildRules }    = await import('../src/lib/rules.js');
const { blockedReason } = await import('../src/lib/openPages.js');
const why = (policy, url, ...rest) => blockedReason(url, buildRules(policy, ...rest));

test('a lesson covers every page that isn\'t on its list', () => {
  const lesson = { mode: 'lesson', resolvedAllowDomains: ['khanacademy.org'], resolvedDenyDomains: ['ads.khanacademy.org'] };
  assert.equal(why(lesson, 'https://game.example/play?x=1'), 'lesson');
  assert.equal(why(lesson, 'https://www.khanacademy.org/math'), null);
  assert.equal(why(lesson, 'https://ads.khanacademy.org/'), 'policy');
  assert.equal(why(lesson, 'https://notkhanacademy.org/'), 'lesson');
  assert.equal(why(lesson, 'https://game.example/', ['game.example']), 'lesson');
});

test('pages that never use the network are stopped too, but only where just some sites are open', () => {
  const pages = ['data:text/html,<h1>game', 'blob:https://game.example/1', 'file:///home/chronos/user/MyFiles/game.html'];
  for (const url of pages) {
    assert.equal(why({ mode: 'lesson' }, url), 'lesson', url);
    assert.equal(why({ mode: 'penalty_box' }, url), 'penalty', url);
    assert.equal(why({ mode: 'standard', defaultAction: 'block' }, url), 'policy', url);
    assert.equal(why({ mode: 'standard' }, url), null, url);
  }
  // A worksheet someone downloaded, and Chrome's own pages
  for (const url of ['file:///home/chronos/user/MyFiles/sheet.pdf', 'chrome://newtab/', 'about:blank', 'not an address']) {
    assert.equal(why({ mode: 'lesson' }, url), null, url);
  }
  assert.equal(why({ mode: 'lesson', resolvedAllowDomains: ['ok.example'] }, 'blob:https://ok.example/1'), null);
});

test('an ordinary policy: blocked sites, page addresses, codes and the teacher\'s blocks', () => {
  const policy = {
    mode: 'standard', resolvedDenyDomains: ['bad.example'], resolvedAllowDomains: ['tube.example'], lessonDenyDomains: ['fun.example'],
    resolvedUrlRules: [{ pattern: '||tube.example/watch?v=1^', rule_type: 'deny' }, { pattern: '||bad.example/ok/*.html|', rule_type: 'allow' }],
  };
  assert.equal(why(policy, 'https://good.example/'), null);
  assert.equal(why(policy, 'https://www.bad.example/'), 'policy');
  assert.equal(why(policy, 'https://bad.example/ok/a.html'), null);
  assert.equal(why(policy, 'https://bad.example/ok/a.html?x'), 'policy');
  assert.equal(why(policy, 'https://tube.example/'), null);
  assert.equal(why(policy, 'https://tube.example/watch?v=1&t=2'), 'policy');
  assert.equal(why(policy, 'https://tube.example/watch?v=12'), null);
  assert.equal(why(policy, 'https://bad.example/', ['bad.example', 'fun.example']), null);
  assert.equal(why(policy, 'https://fun.example/', ['bad.example', 'fun.example']), 'lesson');
});

test('nothing is covered without rules, as in Passive Mode', () => {
  assert.equal(blockedReason('https://game.example/', []), null);
  assert.equal(why({ mode: 'open' }, 'https://game.example/'), null);
});

test('a locked test keeps its own page', () => {
  const locked = { mode: 'lockdown', lockdownTargetUrl: 'https://docs.google.com/forms/d/x/viewform' };
  assert.equal(why(locked, 'https://docs.google.com/forms/d/x/formResponse'), null);
  assert.equal(why(locked, 'https://docs.google.com/document/d/y'), 'lockdown');
});
