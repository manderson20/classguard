// Signs in through the sign-in page as an admin and as a teacher, opens every
// page in App.jsx, clicks every link in the menu, and lets the teacher start
// and end a class. A page fails when its script stops, when the API answers
// with an error, or when it is empty or sends the person elsewhere.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { check, finish, ADMIN, TEACHER, PASSWORD, BASE } from './lib.js';

const ids = JSON.parse(process.env.EXAMPLES);

// Pages that go somewhere else on purpose.
const REDIRECTS = {
  '/admin/ipam/subnets/*': /^\/admin\/dhcp$/,
  '/admin/staff-analytics': /^\/admin\/usage$/,
  '/admin/dry-run': /^\/admin\/passive-mode$/,
  '/admin/policy-simulator': /^\/admin\/policy-map$/,
  '/admin/policy-inheritance': /^\/admin\/policy-map$/,
  '/classpulse/lessons/new': /^\/classpulse\/lessons\/[^/]+\/edit$/,
};
// API errors a page expects. Each needs a reason.
const EXPECTED = [
  // Notes of a lesson are only for the students of its class.
  /^404 .*\/lesson-notes\/[^/]+$/,
  // This person has no security training record.
  /^404 .*\/infoseciq\/learners\/by-email\//,
  // Asks the real GitHub for the newest version.
  /^502 .*\/ha\/check-update$/,
];

const source = readFileSync(new URL('../../frontend/src/App.jsx', import.meta.url), 'utf8');
const routes = [...source.matchAll(/<Route path="([^"]+)"/g)].map(m => m[1])
  .filter(path => path !== '*' && !/^\/(setup|login|auth\/callback|wizard|pulse\/:code)$/.test(path));
// A new kind of page about one thing needs an example in seed.js.
const address = route => route.replace(/^(.*?)\/:(\w+)/, (part, start, name) => {
  const id = ids[part] ?? ids[name];
  if (!id) throw new Error(`No example for ${route}: add one in tests/server/seed.js`);
  return `${start}/${id}`;
});

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--no-sandbox'],
});

// Collects what goes wrong on a page; call the result for what came since the last call.
function watch(page) {
  let problems = new Set();
  page.on('pageerror', err => problems.add(`script error: ${err.message.slice(0, 200)}`));
  page.on('response', res => {
    const line = `${res.status()} ${new URL(res.url()).pathname}`;
    if (res.status() >= 400 && res.url().startsWith(BASE) && !EXPECTED.some(e => e.test(line))) problems.add(line);
  });
  return () => { const found = [...problems]; problems = new Set(); return found; };
}
async function look(page) {
  // A page without the menu only says "Loading…" until its data is shown.
  await page.waitForFunction(() => document.body.innerText.trim().length >= 20, null, { timeout: 5000 }).catch(() => {});
  const text = (await page.locator('body').innerText()).trim();
  if (text.length < 20) return ['the page is empty'];
  return /You don't have access to this page/.test(text) ? ['no access'] : [];
}

async function visit(email, paths) {
  const who = email.split('@')[0];
  const context = await browser.newContext({ baseURL: BASE });
  const first = await context.newPage();
  const problems = watch(first);
  await first.goto('/login');
  await first.fill('input[type=email]', email);
  await first.fill('input[type=password]', PASSWORD);
  await first.keyboard.press('Enter');
  await first.getByRole('navigation', { name: 'Main' }).waitFor();
  check(`${who} signs in on the website`, true);

  // By address, a few at a time
  const waiting = [...paths];
  let good = 0;
  const failed = new Map(); // problem -> the pages that have it, since one in the menu shows on all
  await Promise.all([1, 2, 3].map(async () => {
    const page = await context.newPage();
    const since = watch(page);
    for (let path; (path = waiting.shift());) {
      const wrong = [];
      await page.goto(path, { waitUntil: 'networkidle' }).catch(err => wrong.push(err.message.split('\n')[0]));
      wrong.push(...since(), ...await look(page));
      const at = new URL(page.url()).pathname;
      if (!(REDIRECTS[path]?.test(at) ?? at === path)) wrong.push(`went to ${at}`);
      if (!wrong.length) good++;
      for (const problem of wrong) failed.set(problem, [...(failed.get(problem) ?? []), path]);
    }
    await page.close();
  }));
  for (const [problem, on] of failed) {
    check(`${who}: ${problem}`, false, `on ${on.slice(0, 3).join(', ')}${on.length > 3 ? ` and ${on.length - 3} more` : ''}`);
  }
  check(`${who} opened ${good} of ${paths.length} pages`, good === paths.length);

  // Through the menu, as one long list
  await first.getByRole('button', { name: 'Switch to full list' }).click({ timeout: 2000 }).catch(() => {});
  const menu = first.getByRole('navigation', { name: 'Main' });
  const links = [...new Set(await menu.getByRole('link').evaluateAll(all => all.map(a => a.getAttribute('href'))))];
  problems();
  let clicked = 0;
  for (const href of links.filter(link => link !== '/help')) {
    await menu.locator(`a[href="${href}"]`).first().click();
    await first.waitForURL(url => url.pathname === href, { timeout: 5000 }).catch(() => {});
    await first.waitForLoadState('networkidle');
    const wrong = [...problems(), ...await look(first)];
    if (new URL(first.url()).pathname !== href) wrong.push(`went to ${new URL(first.url()).pathname}`);
    if (wrong.length) check(`${who} clicks ${href} in the menu`, false, wrong.join('; ')); else clicked++;
  }
  // Help opens over the page. Back closes it, and the page is still as it was.
  // The address changes a moment before the page does, so wait for the menu too.
  const before = new URL(first.url()).pathname;
  await menu.locator(`a[href="${before}"][aria-current="page"]`).first().waitFor();
  await first.evaluate(() => { document.querySelector('main').firstElementChild.dataset.same = '1'; });
  await menu.locator('a[href="/help"]').first().click();
  const help = first.getByRole('dialog', { name: 'Help' });
  await help.getByRole('link').nth(1).waitFor();
  await first.goBack();
  await help.waitFor({ state: 'detached' });
  const stayed = new URL(first.url()).pathname === before && await first.locator('main > [data-same]').count() === 1;
  check(`${who} opens and closes Help without leaving the page`, stayed);
  if (stayed) clicked++;
  check(`${who} clicked ${clicked} of ${links.length} menu links`, links.length > 3 && clicked === links.length);

  // On a phone the menu is folded away and closes after a click
  await first.setViewportSize({ width: 390, height: 800 });
  await first.getByRole('button', { name: 'Open menu' }).click();
  await menu.getByRole('link').first().click();
  await menu.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  check(`${who} uses the menu on a phone`, await menu.count() === 0);
  await first.setViewportSize({ width: 1280, height: 720 });
  return { page: first, problems };
}

async function runClass({ page, problems }) {
  await page.goto(`/classes/${ids.classId}`);
  await page.getByRole('button', { name: 'Start Class' }).click();
  await page.waitForURL('**/lesson');
  await page.goto(`/classes/${ids.classId}`);
  await page.getByRole('button', { name: 'End Class' }).click();
  await page.getByRole('button', { name: 'Start Class' }).waitFor();
  const wrong = problems();
  check('teacher starts and ends a class', !wrong.length, wrong.join('; '));
}

const all = [...new Set(routes)].map(address);
await Promise.all([
  visit(ADMIN, all),
  visit(TEACHER, all.filter(path => !/^\/(admin|fleet|wallboard)/.test(path)))
    .then(runClass).catch(err => check('teacher', false, err.message)),
]).catch(err => check('admin', false, err.message));
await browser.close();
finish();
