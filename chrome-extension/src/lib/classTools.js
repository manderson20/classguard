// What a teacher's filter does besides allowing and blocking websites: opens
// websites when class starts, and limits how many tabs can be open.
const OPENED_KEY = 'cg_class_opened'; // { id, urls } for the class going on

// Called after every policy sync. Each website opens once per class, so closing
// it is fine and a student who arrives late still gets it.
export function openClassPages(policy) {
  // One after the other: a ClassPulse lock looks for the lesson's tab after this
  last = last.then(() => openMissing(policy)).catch(() => {});
  return last;
}
let last = Promise.resolve();

async function openMissing(policy) {
  const urls = policy?.mode === 'lockdown' || policy?.mode === 'penalty_box' ? [] : policy?.lessonOpenUrls || [];
  const id = policy?.lessonSessionId;
  if (!id || !urls.length) return;
  const { [OPENED_KEY]: before } = await chrome.storage.local.get(OPENED_KEY);
  const done = before?.id === id ? before.urls : [];
  const next = urls.filter(u => !done.includes(u));
  if (!next.length) return;
  // Saved first: two syncs close together must not open them twice.
  await chrome.storage.local.set({ [OPENED_KEY]: { id, urls: [...done, ...next] } });
  // A lock that came with a ClassPulse lesson may have opened it already.
  const open = (await chrome.tabs.query({})).map(t => t.pendingUrl || t.url || '');
  for (const url of next.filter(u => !open.includes(u))) await openTab({ url, active: url === next[0] });
}

// Shows the tab that has this address, and opens one only if there is none.
export async function showTab(url) {
  const at = t => t.pendingUrl || t.url || '';
  const open = (await chrome.tabs.query({})).find(t => at(t).startsWith(url));
  if (!open) return openTab({ url });
  await chrome.tabs.update(open.id, { active: true }).catch(() => {});
  if (open.windowId !== undefined) await chrome.windows.update(open.windowId, { focused: true }).catch(() => {});
}

// Opens a tab for the teacher, which the limit below lets through.
let opening = 0;
export async function openTab(tab) {
  opening += 1;
  await chrome.tabs.create(tab).catch(() => { opening -= 1; });
}

// Tabs that were already open stay, so nobody loses work when class starts.
// Only a new one over the limit closes.
export async function limitTabs(tab, policy, tell) {
  if (opening > 0) { opening -= 1; return; }
  const most = policy?.lessonMaxTabs;
  if (!most || policy.mode === 'lockdown') return;
  const open = await chrome.tabs.query({});
  if (open.length <= most || !open.some(t => t.id === tab.id)) return;
  await chrome.tabs.remove(tab.id).catch(() => {});
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (active) tell(active.id, `Your teacher set a limit of ${most} open ${most === 1 ? 'tab' : 'tabs'}. Close one to open another.`);
}
