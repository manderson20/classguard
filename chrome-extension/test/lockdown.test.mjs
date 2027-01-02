// Which pages are part of a lockdown test, and where a test's link leads.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const stored = {};
globalThis.chrome = {
  runtime: { id: 'classguardextensionid', getURL: path => `chrome-extension://classguardextensionid${path}` },
  storage: { local: { get: async key => ({ [key]: stored[key] }), set: async values => { Object.assign(stored, values); } } },
};
const { buildRules } = await import('../src/lib/rules.js');
const { blockedReason } = await import('../src/lib/openPages.js');
const { followTest, testBehindSignIn } = await import('../src/lib/testAddress.js');

const FORM = 'https://docs.google.com/forms/d/e/ABC/viewform';
const opens = (target, address, final) =>
  blockedReason(address, buildRules({ mode: 'lockdown', lockdownTargetUrl: target, lockdownFinalUrl: final })) === null;

test('a Google Form opens, also for a second Google account, and no other form does', () => {
  for (const address of [FORM, 'https://docs.google.com/forms/d/e/ABC/formResponse', 'https://docs.google.com/forms/u/1/d/e/ABC/viewform?pli=1']) assert.ok(opens(FORM, address), address);
  for (const address of ['https://docs.google.com/forms/d/e/ABCD/viewform', 'https://docs.google.com/forms/u/0/', 'https://docs.google.com/document/d/ABC/edit', 'https://drive.google.com/']) assert.ok(!opens(FORM, address), address);
});

test('a short link opens the form it leads to', () => {
  assert.ok(opens('https://forms.gle/x', FORM, FORM));
  assert.ok(!opens('https://forms.gle/x', 'https://docs.google.com/forms/d/e/OTHER/viewform', FORM));
  // Not known where it leads, such as right after the network came back.
  assert.ok(opens('https://forms.gle/x', FORM));
  assert.ok(!opens('https://forms.gle/x', 'https://docs.google.com/document/d/x/edit'));
});

test('a quiz on another website opens with its folder, over https too', () => {
  assert.ok(opens('http://quiz.example/take/12', 'https://quiz.example/take/12?page=2'));
  assert.ok(!opens('http://quiz.example/take/12', 'https://quiz.example/chat'));
});

test('the test page loads its own files, but shows no other website in a frame', () => {
  const rule = buildRules({ mode: 'lockdown', lockdownTargetUrl: FORM }).find(r => r.condition.initiatorDomains?.some(d => d === 'docs.google.com'));
  assert.ok(rule.condition.resourceTypes.includes('image') && rule.condition.resourceTypes.includes('script'));
  assert.ok(!['main_frame', 'sub_frame', 'object'].some(type => rule.condition.resourceTypes.includes(type)));
});

test('a link is followed once, and again while the network is off', async () => {
  let asked = 0;
  const policy = { mode: 'lockdown', lockdownTargetUrl: 'https://forms.gle/x' };
  globalThis.fetch = async () => { asked++; throw new Error('offline'); };
  assert.equal((await followTest(policy)).lockdownFinalUrl, undefined);
  globalThis.fetch = async () => { asked++; return { url: FORM }; };
  assert.equal((await followTest(policy)).lockdownFinalUrl, FORM);
  assert.equal((await followTest(policy)).lockdownFinalUrl, FORM);
  assert.equal(asked, 2);
  const free = { mode: 'standard' };
  assert.equal(await followTest(free), free);
});

test('a sign-in page names the test behind it', () => {
  assert.equal(testBehindSignIn(`https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent(FORM)}`), FORM);
  assert.equal(testBehindSignIn('https://accounts.google.com/ServiceLogin'), null);
  assert.equal(testBehindSignIn(FORM), FORM);
});
