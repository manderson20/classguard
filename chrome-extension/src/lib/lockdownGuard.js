// Lockdown Browser for tests: the part about tabs and windows.
//
// rules.js decides which pages load. This keeps the student on the test: one tab,
// in one full-screen window, in front. Every event and a timer lead to the same
// check (hold), which compares what is open with what should be and repairs it,
// so it doesn't matter in which order Chrome tells us things or what was missed
// while it was closed or asleep.
//
// It stays a SOFT lock. An extension can't stop another program from opening. It
// brings the test back to the front and tells the teacher.

import { apiFetch } from './api.js';
import { getStoredJWT } from './auth.js';
import { blockedReason } from './openPages.js';
import { currentRules } from './rules.js';

const STATE_KEY  = 'cg_lockdown';        // { sessionId, targetUrl, endsAt, tabId, windowId, before, full }
                                         // before: how the window was, full: it has been full screen
const EVENTS_KEY = 'cg_lockdown_events'; // not sent yet, such as while the network is off
const RUNNING_KEY = 'cg_lockdown_running'; // gone when Chrome closes
const CHECK_MS   = 2000;
const MIN_LOG_INTERVAL_MS = 3000;
const MAX_WAITING = 200;
// A test page that keeps sending the student somewhere else shows the block page
// after this many tries, rather than going round forever.
const MAX_RETURNS = 3;
const RETURNS_MS  = 15_000;

let lastLoggedAt = {};
let returns = [];
let away = false;
let timer = null;

function isPastEnd(endsAt) {
  return !!endsAt && new Date(endsAt).getTime() <= Date.now();
}

const getState = async () => (await chrome.storage.local.get(STATE_KEY))[STATE_KEY] || null;
const setState = (state) => chrome.storage.local.set({ [STATE_KEY]: state });

// One at a time, so that two events never repair the same thing twice. Chrome
// doesn't always answer while a window is changing, and the next check must not
// wait for that.
const TURN_MS = 5000;
let queue = Promise.resolve();
function inTurn(work) {
  const result = queue.then(work);
  queue = queue.then(() => Promise.race([result.catch(() => {}), new Promise(done => { setTimeout(done, TURN_MS); })]));
  return result;
}

// ---------------------------------------------------------------------------
// What the teacher gets to see. Kept until the server has it.
// ---------------------------------------------------------------------------
async function logEvent(state, type, detail = null) {
  const now = Date.now();
  if (now - (lastLoggedAt[type] || 0) < MIN_LOG_INTERVAL_MS) return;
  lastLoggedAt[type] = now;
  const { [EVENTS_KEY]: waiting = [] } = await chrome.storage.local.get(EVENTS_KEY);
  waiting.push({ id: crypto.randomUUID(), sessionId: state.sessionId, event_type: type, detail: detail?.slice(0, 500) || null, occurred_at: new Date(now).toISOString() });
  await chrome.storage.local.set({ [EVENTS_KEY]: waiting.slice(-MAX_WAITING) });
  sendEvents();
}

let sending = null;
export function sendEvents() {
  sending ??= send().catch(() => {}).finally(() => { sending = null; });
  return sending;
}
async function send() {
  for (;;) {
    const { [EVENTS_KEY]: [next] = [] } = await chrome.storage.local.get(EVENTS_KEY);
    const jwt = next && await getStoredJWT();
    if (!jwt) return;
    const { id, sessionId, ...body } = next;
    try {
      await apiFetch(`/extension/lockdown/${sessionId}/event`, { method: 'POST', jwt, body });
    } catch (err) {
      // Anything the server understood and refused won't go better next time.
      if (![400, 403, 404].includes(err.status)) return;
    }
    await inTurn(async () => {
      const { [EVENTS_KEY]: waiting = [] } = await chrome.storage.local.get(EVENTS_KEY);
      await chrome.storage.local.set({ [EVENTS_KEY]: waiting.filter(e => e.id !== id) });
    });
  }
}

// ---------------------------------------------------------------------------
// For a policy the server couldn't confirm (the offline cached copy): if its
// lockdown session's end time has passed, fall back to the same policy in
// standard mode. The resolved policy still carries the base policy's
// allow/deny lists, so normal filtering applies until the next successful
// sync brings the real post-lockdown policy.
// ---------------------------------------------------------------------------
export function dropExpiredLockdown(policy) {
  if (policy?.mode !== 'lockdown' || !isPastEnd(policy.lockdownEndsAt)) return policy;
  return {
    ...policy,
    mode:              'standard',
    lockdownSessionId: null,
    lockdownTargetUrl: null,
    lockdownEndsAt:    null,
  };
}

// ---------------------------------------------------------------------------
// Called from syncPolicy() after every policy fetch.
// ---------------------------------------------------------------------------
export function applyLockdownState(policy) {
  return inTurn(async () => {
    const state = await getState();
    const wanted = policy?.mode === 'lockdown' && !!policy.lockdownSessionId && !isPastEnd(policy.lockdownEndsAt);
    if (!wanted) {
      if (state) await release(state);
      return;
    }
    const { lockdownSessionId: sessionId, lockdownTargetUrl: targetUrl, lockdownEndsAt: endsAt = null } = policy;
    if (state?.sessionId === sessionId) {
      await hold();
      return;
    }
    // A tab of its own, so Back doesn't lead out of the test.
    returns = [];
    away = false;
    await setState({ sessionId, targetUrl, endsAt, tabId: null, windowId: null, before: state?.before || null });
    await hold();
  });
}

async function release(state) {
  await chrome.storage.local.remove(STATE_KEY);
  clearInterval(timer);
  timer = null;
  // Windows sometimes ignores this while the window is still changing, so it is
  // checked, and it goes to maximized only from a normal window.
  for (let i = 0; i < 8; i++) {
    const win = await chrome.windows.get(state.windowId).catch(() => null);
    if (win?.state !== 'fullscreen') break;
    await chrome.windows.update(win.id, { state: 'normal' }).catch(() => {});
    await new Promise(done => { setTimeout(done, 300); });
  }
  if (state.before === 'maximized') await chrome.windows.update(state.windowId, { state: 'maximized' }).catch(() => {});
}

// Must be called synchronously at the service worker's top level. Chrome stops
// an idle service worker, such as while the lid is closed, and wakes it only for
// listeners that were there on its first run.
export function registerLockdownListeners() {
  const check = () => { inTurn(hold).catch(() => {}); };
  chrome.tabs.onCreated.addListener(() => check());
  chrome.tabs.onRemoved.addListener(() => check());
  chrome.tabs.onActivated.addListener(() => check());
  chrome.tabs.onAttached.addListener(() => check());
  chrome.tabs.onUpdated.addListener((tabId, change) => { if (change.url) check(); });
  chrome.windows.onFocusChanged.addListener(() => check());
  chrome.windows.onBoundsChanged.addListener(() => check());
  // After a restart of Chrome or of this service worker.
  check();
}

// ---------------------------------------------------------------------------
// The check.
// ---------------------------------------------------------------------------
const addressOf = (tab) => tab.pendingUrl || tab.url || '';

async function hold() {
  let state = await getState();
  if (!state) return;
  if (isPastEnd(state.endsAt)) {
    // Also without a network: a student who is done never stays locked.
    await release(state);
    return;
  }
  // Calling Chrome this often also keeps the service worker running.
  timer ??= setInterval(() => { inTurn(hold).catch(() => {}); }, CHECK_MS);

  const rules  = await currentRules();
  // Until the test's own rules are there, any page would seem to be part of it.
  const locked = blockedReason('https://not-the-test.invalid/', rules) === 'lockdown';
  const inTest = (tab) => /^https?:/.test(addressOf(tab)) && locked && !blockedReason(addressOf(tab), rules);

  let tabs = await chrome.tabs.query({});
  let test = tabs.find(t => t.id === state.tabId);
  if (!test) {
    // Chrome gives tabs new numbers when it starts again.
    const { [RUNNING_KEY]: running } = await chrome.storage.session.get(RUNNING_KEY);
    if (state.tabId != null) await logEvent(state, 'tab_closed', running ? null : 'chrome_was_closed');
    test = (state.tabId != null && tabs.find(inTest)) || await openTest(state);
    if (!test) return;
  }
  if (test.id !== state.tabId || test.windowId !== state.windowId) {
    const { state: before } = await chrome.windows.get(test.windowId).catch(() => ({}));
    state = { ...state, tabId: test.id, windowId: test.windowId, before: state.before || before || null, full: false };
    await setState(state);
    await chrome.storage.session.set({ [RUNNING_KEY]: true });
    tabs = await chrome.tabs.query({});
  }

  // Everything else closes, apart from a teacher's own lock screen.
  const lockPage = chrome.runtime.getURL('/lock.html');
  const others   = tabs.filter(t => t.id !== test.id && !addressOf(t).startsWith(lockPage));
  const covered  = tabs.some(t => t.windowId === test.windowId && t.active && addressOf(t).startsWith(lockPage));
  // A page that asks "Leave site?" must not hold up the rest.
  await Promise.race([Promise.all(others.map(t => chrome.tabs.remove(t.id).catch(() => {}))), new Promise(r => { setTimeout(r, 1000); })]);
  // Once the test fills the screen, everything else is new.
  if (state.full && others.length) {
    const [other] = others;
    await logEvent(state, other.windowId === test.windowId ? 'new_tab' : 'new_window', addressOf(other));
  }
  if (!test.active && !covered) await chrome.tabs.update(test.id, { active: true }).catch(() => {});

  if (locked && addressOf(test) && !inTest(test)) await bringBack(state, test);

  const win = await chrome.windows.get(test.windowId).catch(() => null);
  if (!win) return;
  const leaving = win.state === 'minimized' ? 'window_minimized' : !win.focused && 'another_app_or_window';
  if (leaving) {
    // Once each time the student leaves, however long they stay away.
    if (!away && state.full) await logEvent(state, 'focus_loss', leaving);
    away = true;
    await chrome.windows.update(win.id, { focused: true }).catch(() => {});
    // A minimized window has to open again before it can fill the screen.
    if (win.state === 'minimized') return;
  } else {
    away = false;
  }
  if (win.state !== 'fullscreen') {
    if (state.full) await logEvent(state, 'fullscreen_exit');
    const now = await chrome.windows.update(win.id, { state: 'fullscreen' }).catch(() => null);
    if (now?.state === 'fullscreen' && !state.full) await setState({ ...state, full: true });
  }
}

async function openTest({ targetUrl }) {
  const [win] = (await chrome.windows.getAll({ windowTypes: ['normal'] })).filter(w => !w.incognito);
  if (win) return chrome.tabs.create({ url: targetUrl, windowId: win.id, active: true });
  // On a Chromebook or a Mac, Chrome goes on without any window.
  const made = await chrome.windows.create({ url: targetUrl, focused: true });
  return made.tabs[0];
}

// Back to where the student was, which keeps the answers Chrome still has.
async function bringBack(state, test) {
  const now = Date.now();
  returns = returns.filter(at => now - at < RETURNS_MS);
  if (returns.length >= MAX_RETURNS) return;
  returns.push(now);
  await logEvent(state, 'left_page', siteOf(test));
  // Twice away from the test: Back didn't help.
  const back = returns.length === 1 && await chrome.tabs.goBack(test.id).then(() => true, () => false);
  if (!back) await chrome.tabs.update(test.id, { url: state.targetUrl }).catch(() => {});
}

// The block page has the address that was blocked after its #.
function siteOf(tab) {
  const address = addressOf(tab);
  const blocked = address.startsWith(chrome.runtime.getURL('/blocked.html')) && address.split('#')[1];
  return blocked || address;
}
