// Screen time: the stretches of time this device was in use.
//
// Kept on the device until the server confirms them, so time offline counts
// too. Sending a stretch again is harmless: each has its own id, and the
// server only ever makes it longer.
//
// What counts as in use:
//   - unlocked, and touched in the last few minutes. The school chooses how many,
//     and the server sends it with every heartbeat. (Chrome knows this for the
//     whole device on ChromeOS, macOS and Windows, not only for its own windows)
//   - or a video, call or full-screen presentation in front, for at most
//     WATCH_LIMIT_MS since the last touch, so a device left playing overnight
//     doesn't add hours.
const IDLE_MINUTES = 10; // until the server has said
export const WATCH_LIMIT_MS = 2 * 60 * 60 * 1000;
// Looked at every 30 seconds. A longer gap means that the device was asleep or
// its clock changed, so that time doesn't count.
export const MAX_GAP_MS     = 90 * 1000;
const KEEP = 1000; // stretches, if the server can't be reached for days
const KEY  = 'cg_screen_time';

const EMPTY = { stretches: [], open: null, lastLook: 0, lastTouch: 0, off: false, idleMinutes: IDLE_MINUTES };

// The next state, from what the device looks like now.
export function look(state, { now, idle, watching, newId = () => crypto.randomUUID() }) {
  const s = { ...EMPTY, ...state, stretches: [...(state?.stretches || [])] };
  const index  = s.stretches.findIndex(x => x.id === s.open);
  const gap    = now - s.lastLook;
  const steady = gap >= 0 && gap <= MAX_GAP_MS;

  if (idle === 'active') s.lastTouch = now;
  // After the clock is set back, the last touch would be in the future.
  if (s.lastTouch > now) s.lastTouch = now;
  const inUse = !s.off && (idle === 'active' || (idle === 'idle' && watching && now - s.lastTouch < WATCH_LIMIT_MS));

  // It was in use at the last look, so the time since then counts.
  const goesOn = index >= 0 && steady;
  if (goesOn) s.stretches[index] = { ...s.stretches[index], end: now };
  if (!inUse) s.open = null;
  else if (!goesOn) {
    s.open = newId();
    s.stretches.push({ id: s.open, start: now, end: now });
    s.stretches = s.stretches.slice(-KEEP);
  }
  s.lastLook = now;
  return s;
}

// The server has these. One that is still going on, or that grew while it was
// being sent, is sent again next time.
export function confirm(state, sent) {
  const ends = new Map(sent.map(x => [x.id, x.end]));
  return { ...state, stretches: state.stretches.filter(x => x.id === state.open || ends.get(x.id) !== x.end) };
}

// Runs in the page. A muted background clip or a small ad doesn't count.
export function pageIsPlaying() {
  if (document.fullscreenElement) return true;
  return [...document.querySelectorAll('video')].some((v) => {
    const box = v.getBoundingClientRect();
    return !v.paused && !v.ended && v.readyState > 2 && !(v.loop && v.muted)
      && box.width * box.height > innerWidth * innerHeight / 4;
  });
}

async function isWatching() {
  const windows = await chrome.windows.getAll({ populate: true }).catch(() => []);
  const front = windows.filter(w => w.state !== 'minimized').map(w => w.tabs?.find(t => t.active)).filter(Boolean);
  if (front.some(t => t.audible)) return true;
  for (const tab of front) {
    // Refused on Chrome's own pages, where nothing plays.
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true }, func: pageIsPlaying,
    }).catch(() => []);
    if (results.some(r => r.result)) return true;
  }
  return false;
}

const load = async () => ({ ...EMPTY, ...(await chrome.storage.local.get(KEY))[KEY] });

// One change at a time: the timer and Chrome's idle event can come together.
let queue = Promise.resolve();
function change(next) {
  const run = queue.then(async () => {
    const state = next(await load());
    await chrome.storage.local.set({ [KEY]: state });
    return state;
  });
  queue = run.catch(() => {});
  return run;
}

// Chrome's idle event uses the same time. It forgets it when the browser
// restarts, so this is also called then.
export async function followIdleSetting() {
  chrome.idle.setDetectionInterval((await load()).idleMinutes * 60);
}

export async function recordScreenTime(idleNow) {
  const idle = idleNow || await chrome.idle.queryState((await load()).idleMinutes * 60);
  const watching = idle === 'idle' && await isWatching();
  const now = Date.now();
  return change(state => look(state, { now, idle, watching }));
}

// What to send with a heartbeat. The oldest first, and `now` lets the server
// correct a wrong clock.
export async function screenTimeToSend() {
  const [{ stretches }, { os }] = await Promise.all([load(), chrome.runtime.getPlatformInfo()]);
  return { now: Date.now(), os, stretches: stretches.slice(0, 200) };
}

export async function screenTimeSent(sent, reply) {
  // A server from before this was added doesn't answer about it.
  if (typeof reply?.record_screen_time !== 'boolean') return;
  const minutes = reply.screen_time_idle_minutes;
  const before  = (await load()).idleMinutes;
  const { idleMinutes } = await change(state => ({
    ...(reply.record_screen_time ? { ...confirm(state, sent.stretches), off: false } : { ...EMPTY, off: true }),
    idleMinutes: Number.isInteger(minutes) && minutes > 0 ? minutes : state.idleMinutes,
  }));
  if (idleMinutes !== before) await followIdleSetting();
}
