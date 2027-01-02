import test   from 'node:test';
import assert from 'node:assert/strict';

let stored = {};
let tabs = [];
globalThis.chrome = {
  storage: { local: { get: async k => ({ [k]: stored[k] }), set: async (v) => { Object.assign(stored, v); } } },
  tabs: {
    create: async (t) => { tabs.push({ id: tabs.length + 1, ...t }); },
    update: async (id, change) => { Object.assign(tabs.find(t => t.id === id), change); },
    remove: async (id) => { tabs = tabs.filter(t => t.id !== id); },
    query: async ({ active } = {}) => (active ? tabs.slice(0, 1) : tabs),
  },
};
const { openClassPages, limitTabs, openTab, showTab } = await import('../src/lib/classTools.js');
const policy = { mode: 'standard', lessonSessionId: 'one', lessonOpenUrls: ['https://a.example/', 'https://b.example/'], lessonMaxTabs: 3 };
const urls = () => tabs.map(t => t.url);

test('websites open once for each class, and count as opened by the teacher', async () => {
  await openClassPages(policy);
  await openClassPages(policy);
  assert.deepEqual(urls(), ['https://a.example/', 'https://b.example/']);
  await openClassPages({ ...policy, lessonOpenUrls: [...policy.lessonOpenUrls, 'https://c.example/'] });
  assert.deepEqual(urls().at(-1), 'https://c.example/');
  for (const tab of [...tabs]) await limitTabs(tab, { ...policy, lessonMaxTabs: 1 }, assert.fail);
  assert.equal(tabs.length, 3);
  for (const mode of ['lockdown', 'penalty_box']) await openClassPages({ ...policy, mode, lessonSessionId: 'two' });
  assert.equal(tabs.length, 3);
});

test('a page that is already open is not opened twice', async () => {
  const before = tabs;
  tabs = [{ id: 1, url: 'https://a.example/' }];
  await openClassPages({ ...policy, lessonSessionId: 'three' });
  assert.deepEqual(urls(), ['https://a.example/', 'https://b.example/']);
  await limitTabs(tabs.at(-1), policy, assert.fail);
  tabs = before;
});

test('only a new tab over the limit closes, and the student is told', async () => {
  const told = [];
  const tell = (id, text) => told.push([id, text]);
  tabs.push({ id: 9, url: 'new' });
  await limitTabs({ id: 9 }, policy, tell);
  assert.equal(tabs.length, 3);
  assert.deepEqual(told, [[1, 'Your teacher set a limit of 3 open tabs. Close one to open another.']]);
  tabs.push({ id: 10, url: 'new' });
  await limitTabs({ id: 10 }, { mode: 'standard' }, assert.fail);
  await openTab({ url: 'teacher' });
  await limitTabs(tabs.at(-1), policy, assert.fail);
  assert.equal(tabs.length, 5);
});

test('a lesson that is open already is shown, also while it still loads', async () => {
  tabs = [{ id: 1, url: 'https://a.example/' }, { id: 2, url: '', pendingUrl: 'https://school.example/pulse/ABC123' }];
  await showTab('https://school.example/pulse/ABC123');
  assert.deepEqual([tabs.length, tabs[1].active], [2, true]);
  await showTab('https://school.example/pulse/XYZ789');
  assert.equal(urls().at(-1), 'https://school.example/pulse/XYZ789');
});

test('two policies that arrive together open a lesson once, and both wait for it', async () => {
  tabs = [];
  const lesson = { mode: 'standard', lessonSessionId: 'four', lessonOpenUrls: ['https://school.example/pulse/ABC123'] };
  openClassPages(lesson);
  await openClassPages(lesson);
  await showTab(lesson.lessonOpenUrls[0]);
  assert.equal(tabs.length, 1);
});
