// Opens every page in Safari's engine at the sizes of an iPhone and an iPad,
// upright and sideways. A page fails when it is wider than the screen, when
// something sticks out on the right, or when Safari would zoom in on a field
// because its text is smaller than 16 pixels. A wide table or code box may
// scroll inside its own box.
import { webkit, devices } from 'playwright-core';
import { check, finish, signIn, ADMIN, TEACHER, BASE } from './lib.js';
import { pages } from './addresses.js';

const SIGNED_OUT = ['/login', '/pulse', '/my-lesson', '/blocked-dns.html'];

const DEVICES = ['iPhone SE (3rd gen)', 'iPad (gen 7)'];

// Runs inside the page
function misfits() {
  const width = document.documentElement.clientWidth;
  const found = [];
  const name = e => `${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') || e.innerText || e.placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
  const extra = document.documentElement.scrollWidth - width;
  if (extra > 1) found.push(`the page is ${extra} pixels too wide`);
  for (const e of document.querySelectorAll('body *')) {
    const box = e.getBoundingClientRect();
    const style = getComputedStyle(e);
    if (box.width < 3 || box.height < 3 || style.visibility === 'hidden') continue;
    if (e.matches('input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=color]), select, textarea')
      && parseFloat(style.fontSize) < 16) found.push(`small text in ${name(e)}`);
    if (e.tagName === 'MAIN' && e.scrollWidth - e.clientWidth > 1) found.push(`the page is ${e.scrollWidth - e.clientWidth} pixels too wide`);
    if (box.right <= width + 2 || found.length > 5) continue;
    let inside = false; // in a box that scrolls or cuts off by itself
    for (let p = e.parentElement; p && p.tagName !== 'MAIN' && !inside; p = p.parentElement) {
      inside = /auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX) && p.getBoundingClientRect().right <= width + 2;
    }
    if (!inside) found.push(`${name(e)} sticks out`);
  }
  return [...new Set(found)];
}

const browser = await webkit.launch();

async function visit(email, device) {
  const who = email ? email.split('@')[0] : 'signed out';
  const { defaultBrowserType, ...settings } = devices[device];
  const { width, height } = settings.viewport;
  const context = await browser.newContext({ ...settings, baseURL: BASE });
  if (email) await context.addInitScript(t => localStorage.setItem('cg_token', t), await signIn(email));
  const waiting = email ? pages(who) : [...SIGNED_OUT];
  const total = waiting.length;
  const failed = new Map(); // problem -> the pages that have it
  let good = 0;
  let finger = false;
  await Promise.all([1, 2, 3].map(async () => {
    const page = await context.newPage();
    for (let path; (path = waiting.shift());) {
      const wrong = [];
      await page.setViewportSize({ width, height });
      await page.goto(path, { waitUntil: 'networkidle' }).catch(err => wrong.push(err.message.split('\n')[0]));
      for (const sideways of [false, true]) {
        if (sideways) await page.setViewportSize({ width: height, height: width });
        // A chart takes a moment to follow when the screen turns.
        let problems;
        for (let i = 0; i < 20 && (!problems || problems.length); i++) {
          await page.waitForTimeout(150);
          problems = await page.evaluate(misfits);
        }
        for (const problem of problems) wrong.push(`${sideways ? 'sideways' : 'upright'}: ${problem}`);
      }
      finger ||= await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
      if (!wrong.length) good++;
      for (const problem of wrong) failed.set(problem, [...(failed.get(problem) ?? []), path]);
    }
  }));
  for (const [problem, on] of failed) {
    check(`${who}, ${device}, ${problem}`, false, `on ${on.slice(0, 3).join(', ')}${on.length > 3 ? ` and ${on.length - 3} more` : ''}`);
  }
  check(`${who}, ${device}: the page knows it is touched with a finger`, finger);
  check(`${who}, ${device}: ${good} of ${total} pages fit, upright and sideways`, good === total);
  await context.close();
}

console.error(`Safari's engine, WebKit ${browser.version()}`);
for (const device of DEVICES) {
  await Promise.all([visit(ADMIN, device), visit(TEACHER, device), visit(null, device)]).catch(err => check(device, false, err.message));
}
await browser.close();
finish();
