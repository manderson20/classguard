// The address of every page in App.jsx, with the examples of seed.js filled in.
import { readFileSync } from 'node:fs';

export const ids = JSON.parse(process.env.EXAMPLES);

const source = readFileSync(new URL('../../frontend/src/App.jsx', import.meta.url), 'utf8');
const routes = [...source.matchAll(/<Route path="([^"]+)"/g)].map(m => m[1])
  .filter(path => path !== '*' && !/^\/(setup|login|auth\/callback|wizard|pulse\/:code)$/.test(path));
// A new kind of page about one thing needs an example in seed.js.
const address = route => route.replace(/^(.*?)\/:(\w+)/, (part, start, name) => {
  const id = ids[part] ?? ids[name];
  if (!id) throw new Error(`No example for ${route}: add one in tests/server/seed.js`);
  return `${start}/${id}`;
});
const all = [...new Set(routes)].map(address);

export const pages = who => (who === 'admin' ? [...all] : all.filter(path => !/^\/(admin|fleet|wallboard)/.test(path)));
