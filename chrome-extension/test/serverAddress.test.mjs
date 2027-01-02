// A school changes the address of its ClassHawk: Chrome goes along, and finds its
// way back when the address it uses stops working (no browser).
import test   from 'node:test';
import assert from 'node:assert/strict';

const OLD = 'https://old.example', NEW = 'https://new.example';
let stored, managed, up;
globalThis.chrome = { storage: {
  local:   { get: async key => (key in stored ? { [key]: stored[key] } : {}), set: async items => { Object.assign(stored, items); } },
  managed: { get: async () => managed },
} };
globalThis.__BACKEND_URL__ = 'https://built-in.example';
globalThis.fetch = async (url) => {
  if (!up.includes(new URL(url).origin)) throw new TypeError('Failed to fetch');
  return new Response(JSON.stringify({ version: '1' }), { headers: { 'Content-Type': 'application/json' } });
};
let n = 0;
const restart = () => import(`../src/lib/api.js?${n += 1}`); // as when Chrome starts again
const begin = async () => { stored = {}; managed = { serverUrl: OLD }; up = [OLD, NEW]; return restart(); };

test('it moves when the server says so, and stays there after a restart', async () => {
  let api = await begin();
  assert.equal(await api.getServerUrl(), OLD);
  assert.equal(await api.followServer(undefined), false);
  assert.equal(await api.followServer([OLD, NEW]), false, 'not switched yet');
  assert.deepEqual(await api.getServerOrigins(), [OLD, NEW], 'both are its own already');
  assert.equal(await api.followServer([NEW, OLD]), true);
  api = await restart();
  assert.equal(await api.getServerUrl(), NEW);
  managed = { serverUrl: NEW }; // then Google Admin is changed too
  assert.equal(await (await restart()).getServerUrl(), NEW);
});

test('it stays when the new address does not work from where it is', async () => {
  const api = await begin();
  up = [OLD];
  assert.equal(await api.followServer([NEW, OLD]), false);
  assert.equal(await api.getServerUrl(), OLD);
});

test('only whole https addresses count', async () => {
  const api = await begin();
  for (const bad of [['http://new.example', OLD], [`${NEW}/path`, OLD], ['nonsense', OLD], [NEW], 'x']) assert.equal(await api.followServer(bad), false);
  assert.equal(await api.getServerUrl(), OLD);
});

test('it goes back by itself when the new address stops working', async () => {
  const api = await begin();
  await api.followServer([NEW, OLD]);
  assert.equal(await api.findServer(), false, 'it still works');
  up = [];
  assert.equal(await api.findServer(), false, 'offline');
  assert.equal(await api.getServerUrl(), NEW);
  up = [OLD];
  assert.equal(await api.findServer(), true);
  assert.equal(await api.getServerUrl(), OLD);
});

test('another ClassHawk in Google Admin wins over what the last one said', async () => {
  const api = await begin();
  await api.followServer([NEW, OLD]);
  managed = { serverUrl: 'https://other.example' };
  assert.equal(await (await restart()).getServerUrl(), 'https://other.example');
});
