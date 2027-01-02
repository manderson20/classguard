// A lockdown test in a real browser with the built extension, a pretend
// ClassGuard server and a pretend internet. Run on Windows, macOS and Linux by
// .github/workflows/lockdown.yml. By hand, after a build with
// BACKEND_URL=http://127.0.0.1:4555 (any GOOGLE_CLIENT_ID):
//
//   node browser-test/lockdown.mjs        (CHROME=path for another Chromium)
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const EXTENSION = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const PROFILE   = fs.mkdtempSync(path.join(os.tmpdir(), 'lockdown-'));
const FORM      = 'https://docs.google.com/forms/d/e/ABC/viewform';
const QUIZ      = 'https://quiz.example/take/12';
const OTHER     = 'https://www.wikipedia.org/';
const sleep     = (s) => new Promise(done => { setTimeout(done, s * 1000); });

// ---- The server, and every website ----
const FREE = { mode: 'standard', resolvedAllowDomains: [], resolvedDenyDomains: [] };
const server = { policy: FREE, off: false, events: [] };
http.createServer((req, res) => {
  if (server.off) { req.socket.destroy(); return; }
  let body = '';
  req.on('data', d => { body += d; }).on('end', () => {
    if (req.url.startsWith('/api/v1/extension/lockdown/')) server.events.push(JSON.parse(body));
    res.setHeader('content-type', 'application/json');
    res.setHeader('access-control-allow-origin', '*');
    res.end(JSON.stringify(req.url.includes('effective-policy') ? server.policy : req.url.includes('keywords') ? [] : {}));
  });
}).listen(4555, '127.0.0.1');
const website = (req, res) => {
  const host = req.headers.host;
  if (host === 'go.example') { res.writeHead(302, { location: FORM }).end(); return; }
  if (req.url.endsWith('.js')) { res.setHeader('content-type', 'text/javascript'); res.end('window.loaded = true'); return; }
  if (host === 'lh3.googleusercontent.com') { res.setHeader('content-type', 'image/svg+xml'); res.end('<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"/>'); return; }
  res.setHeader('content-type', 'text/html');
  res.end(`<!doctype html><title>${host}</title><h1>${host}</h1><textarea id="answer"></textarea>
    <script src="/static/app.js"></script><img id="picture" src="https://lh3.googleusercontent.com/x">
    <a id="away" href="${OTHER}">away</a>`);
};
const [key, cert] = [path.join(PROFILE, 'key.pem'), path.join(PROFILE, 'cert.pem')];
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-subj', '/CN=test', '-days', '2'], { stdio: 'ignore' });
http.createServer(website).listen(4556, '127.0.0.1');
https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, website).listen(4557, '127.0.0.1');

// ---- The browser ----
let chrome, worker;
const say = (text) => console.log(`       ${text} (${Math.round(performance.now() / 1000)} s)`);
async function open() {
  chrome = await chromium.launchPersistentContext(PROFILE, {
    headless: false, viewport: null, ignoreHTTPSErrors: true, executablePath: process.env.CHROME || undefined,
    args: ['--no-proxy-server', '--no-sandbox', '--host-resolver-rules=MAP *:80 127.0.0.1:4556, MAP *:443 127.0.0.1:4557, EXCLUDE 127.0.0.1',
      '--ignore-certificate-errors', `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
  say('Chrome is open');
  chrome.setDefaultTimeout(5000);
  worker = chrome.serviceWorkers()[0] || await chrome.waitForEvent('serviceworker', { timeout: 30_000 });
  say(`the extension runs: ${worker.url()}`);
  await sleep(2);
  const token = `x.${Buffer.from(JSON.stringify({ exp: 4e9 })).toString('base64')}.x`;
  await act(cg_jwt => self.chrome.storage.local.set({ cg_jwt, cg_user: { id: 'u', role: 'student' } }), token);
  say('a student is signed in');
}
const sync = () => act(() => { self.chrome.alarms.onAlarm.dispatch({ name: 'cg-policy-sync' }); });
// Chrome doesn't always answer, such as while a window is changing.
const inTime = (work) => Promise.race([work, sleep(5).then(() => { throw new Error('no answer'); })]);
const act  = (f, arg) => inTime(worker.evaluate(f, arg));
// On a Mac, the answer to this can stay away although the window is there.
const openWindow = (url) => act(address => { self.chrome.windows.create({ url: address }); }, url);
const windows = () => act(async () => (await self.chrome.windows.getAll({ populate: true }))
  .map(w => ({ id: w.id, state: w.state, focused: w.focused, tabs: w.tabs.map(t => t.pendingUrl || t.url) })));
const page = (address) => chrome.pages().find(p => p.url().startsWith(address));

// ---- Results ----
let failed = 0;
setTimeout(() => { console.log('Took too long'); process.exit(1); }, 180_000).unref();
async function check(what, test, seconds = 15) {
  let good = false;
  for (const until = performance.now() + seconds * 1000; !good && performance.now() < until;) {
    good = await Promise.resolve().then(() => inTime(Promise.resolve(test()))).catch(() => false);
    if (!good) await sleep(0.25);
  }
  if (!good) failed++;
  console.log(`${good ? 'ok    ' : 'FAILED'} ${what} (${Math.round(performance.now() / 1000)} s)`);
  if (!good) console.log('      ', JSON.stringify(await windows().catch(() => null)), JSON.stringify(server.events.map(e => `${e.event_type} ${e.detail}`)));
}
// One window with one tab, on the test, over the whole screen and in front.
const onTest = (address = FORM) => async () => {
  const [win, ...more] = await windows();
  return !more.length && win.tabs.length === 1 && win.tabs[0].startsWith(address) && win.state === 'fullscreen' && win.focused;
};
const told = (type) => () => server.events.some(e => e.event_type === type);
let number = 0;
async function start(address = FORM, ends = null) {
  server.policy = { ...FREE, mode: 'lockdown', lockdownSessionId: `s${++number}`, lockdownTargetUrl: address, lockdownEndsAt: ends };
  await sync();
}

await open();
say(JSON.stringify(await windows()));
await openWindow(OTHER);
await sleep(1);
say(JSON.stringify(await windows().catch(err => err.message)));
await start();
await check('the test opens by itself, and everything else closes', onTest());
await check('pictures in questions load', () => page(FORM).evaluate(() => document.querySelector('#picture').naturalWidth > 0));
await page(FORM).fill('#answer', 'my answer');

await act(url => self.chrome.tabs.create({ url }), OTHER);
await check('a new tab closes', async () => told('new_tab')() && onTest()());
await openWindow(OTHER);
await check('a new window closes', async () => told('new_window')() && onTest()());
await act(() => self.chrome.windows.getAll().then(([w]) => self.chrome.windows.update(w.id, { state: 'minimized' })));
// A Mac can't minimize a full-screen window: it only leaves full screen.
await check('a minimized window comes back', async () => (told('focus_loss')() || (process.platform === 'darwin' && told('fullscreen_exit')())) && onTest()());
await sleep(3.5);
server.events.length = 0;
await act(() => self.chrome.windows.getAll().then(([w]) => self.chrome.windows.update(w.id, { state: 'normal' })));
await check('full screen comes back', async () => told('fullscreen_exit')() && onTest()());
const [program, ...args] = { win32: ['notepad.exe'], darwin: ['open', '-a', 'TextEdit'], linux: ['xterm'] }[process.platform];
const app = spawn(program, args, { stdio: 'ignore' });
app.on('error', err => console.log('      ', err.message));
await check('another app in front is reported', told('focus_loss'));
await check('and the test comes back in front', onTest());
if (process.platform === 'darwin') spawn('pkill', ['-x', 'TextEdit']); else app.kill();
await check('the answers are still there', () => page(FORM).evaluate(() => document.querySelector('#answer').value === 'my answer'));

await page(FORM).click('#away');
await check('a link to another website leads back to the test', async () => told('left_page')() && onTest()());

server.off = true;
server.events.length = 0;
await act(url => self.chrome.tabs.create({ url }), OTHER);
await check('without the server, the test stays', onTest());
server.off = false;
await sync();
await check('and what happened arrives later', told('new_tab'));

server.events.length = 0;
await chrome.close();
await open();
await sync();
await check('after Chrome is opened again, the test is back', onTest());
await check('and the teacher hears that it was closed', () => server.events.some(e => e.detail === 'chrome_was_closed'));

await start(QUIZ);
await check('a quiz on another website opens', onTest(QUIZ));
await check('with its scripts', () => page(QUIZ).evaluate(() => window.loaded === true));
await start('http://go.example/abc');
await check('a short link opens the form it leads to', onTest());

await start(FORM, new Date(Date.now() + 8000).toISOString());
// The same page as before, so look for the new test itself.
const arrived = async () => (await act(() => self.chrome.storage.local.get('cg_lockdown'))).cg_lockdown?.sessionId === `s${number}`;
await check('a test with an end time opens', async () => await arrived() && onTest()());
server.off = true;
await check('it ends by itself without the server, and the window is normal again', async () => (await windows())[0].state !== 'fullscreen', 20);
server.off = false;
server.policy = FREE;
await sync();
await sleep(1);
await act(url => self.chrome.tabs.create({ url }), OTHER);
await sleep(3);
await check('websites open again', () => !!page(OTHER));

await chrome.close();
console.log(failed ? `${failed} failed` : 'Everything passed');
process.exit(failed ? 1 : 0);
