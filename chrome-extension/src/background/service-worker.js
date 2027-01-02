// ClassGuard Service Worker — MV3
// Handles: authentication, policy sync, declarativeNetRequest enforcement,
// tab activity reporting, keyword sync, screenshot capture, and real-time WebSocket.

import { getGoogleToken, getStoredJWT, getStoredUser, storeAuth, clearAuth } from '../lib/auth.js';
import { apiFetch, findServer, followServer, getServerOrigins, getServerUrl } from '../lib/api.js';
import { enforcePolicy }           from '../lib/rules.js';
import { checkOpened, checkOpenPages, checkPage, holdLock } from '../lib/openPages.js';
import { applyLockdownState, dropExpiredLockdown, registerLockdownListeners, sendEvents } from '../lib/lockdownGuard.js';
import { followTest }             from '../lib/testAddress.js';
import { classifyPublicIpLiteral } from '../lib/directIp.js';
import { fixSearchUrl }           from '../lib/googleSearch.js';
import { handleSiteReply }        from '../lib/siteCheck.js';
import { askForPictures, checkImage, sendHits, withImagesCovered } from '../lib/imageCheck.js';
import { checkOpening, forgetBlocked, forgetIfChanged, rememberBlocked } from '../lib/siteLists.js';
import { connectSocket, disconnectSocket, isConnected } from '../lib/socket.js';
import { followIdleSetting, recordScreenTime, screenTimeSent, screenTimeToSend } from '../lib/screenTime.js';
import { deviceId } from '../lib/deviceId.js';
import { isSchoolDevice } from '../lib/schoolDevice.js';
import { showUnblockAnswers } from '../lib/unblockAnswers.js';
import { limitTabs, openClassPages, openTab as createTab, showTab } from '../lib/classTools.js';
import { flushAlerts, sendAlert } from '../lib/alertQueue.js';
import { compile, findConcern, searchIn } from '../lib/concernCheck.js';
import { queueAiTurn, flushAiTurns, clearAiTurns } from '../lib/aiChatQueue.js';

const POLICY_CACHE_KEY   = 'cg_policy';
const POLICY_SYNC_TS_KEY = 'cg_policy_synced_at';
const KEYWORDS_CACHE_KEY = 'cg_keywords';
const BRANDING_CACHE_KEY = 'cg_branding';
const BRANDING_TS_KEY    = 'cg_branding_ts';
const ALARM_POLICY_SYNC  = 'cg-policy-sync';
const ALARM_HEARTBEAT    = 'cg-heartbeat';
const ALARM_KEYWORD_SYNC = 'cg-keyword-sync';
const SEARCH_HOSTS = { url: [{ hostContains: '.google.' }, { hostPrefix: 'google.' }, { hostSuffix: 'bing.com' }] };

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.storage.local.clear();
  init();
});

chrome.runtime.onStartup.addListener(init);

// Event listeners are registered here, synchronously at the top level, not
// in init(): init() only runs on install and browser startup, but MV3 stops
// an idle service worker (e.g. while the lid is closed) and restarts it for
// the next event without running either. Listeners added only in init() were
// missing after such a restart, so the 1-minute policy-sync alarm (which also
// reconnects the socket) and tab reporting could stay dead until the next
// reboot. The alarms themselves persist across restarts; only the listeners
// need re-registering.
chrome.alarms.onAlarm.addListener(onAlarm);
// The moment it's locked, left or used again, not up to 30 seconds later.
chrome.idle.onStateChanged.addListener((state) => { recordScreenTime(state).catch(() => {}); });
chrome.tabs.onUpdated.addListener(onTabUpdated);
chrome.tabs.onRemoved.addListener(onTabRemoved);
chrome.webNavigation.onBeforeNavigate.addListener(onBeforeNavigate);
chrome.webNavigation.onCommitted.addListener(checkSearchUrl, SEARCH_HOSTS);
chrome.webNavigation.onCommitted.addListener(checkSiteLists, { url: [{ schemes: ['http', 'https'] }] });
chrome.webNavigation.onHistoryStateUpdated.addListener(checkSearchUrl, SEARCH_HOSTS);
chrome.webNavigation.onBeforeNavigate.addListener(checkSearch, { url: [{ schemes: ['https', 'http'] }] });
registerLockdownListeners();
chrome.webNavigation.onCommitted.addListener((details) => { checkOpened(details).catch(() => {}); });
// Also a search that was loaded ahead of time, or without loading a page.
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url) checkSearch({ tabId, frameId: 0, url: change.url });
});
chrome.tabs.onActivated.addListener(() => holdLock(createTab));
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (tab.active && (change.url || change.status === 'complete')) holdLock(createTab);
});
chrome.tabs.onCreated.addListener(async (tab) => {
  await limitTabs(tab, await getCachedPolicy(), (tabId, text) => {
    chrome.tabs.sendMessage(tabId, { type: 'CG_SHOW_NOTICE', text }).catch(() => {});
  });
});

// Message bridge for popup and content scripts
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  handleMessage(msg, sender).then(respond).catch((err) => respond({ error: err.message }));
  return true; // keep channel open for async response
});

// ---------------------------------------------------------------------------
// Init — called on install and every browser startup
// ---------------------------------------------------------------------------
async function init() {
  await chrome.alarms.create(ALARM_POLICY_SYNC,  { periodInMinutes: 1 });
  await chrome.alarms.create(ALARM_HEARTBEAT,    { periodInMinutes: 0.5 });
  await chrome.alarms.create(ALARM_KEYWORD_SYNC, { periodInMinutes: 360 }); // every 6 hours

  await followIdleSetting();

  const jwt = await getStoredJWT();
  if (jwt) {
    await syncPolicy(jwt);
    await syncKeywords(jwt);
    await syncBranding();
    await connectSocket({
      jwt,
      onPolicyUpdated:   () => syncPolicy(),
      onScreenshotRequest: (trigger) => captureAndUpload({ trigger }),
      onLiveViewRequest: (data) => captureForLiveView(data?.size),
      onLockRequest:     (data) => lockScreen(data),
      onUnlockRequest:   () => unlockScreen(),
      onOpenTabRequest:  (data) => openTab(data?.url),
      onCloseTabRequest: (data) => closeTab(data?.tabId),
      onChatMessage:     (data) => broadcastChatMessage(data),
      onBroadcastFrame:  (data) => broadcastScreenFrame(data),
      onBroadcastEnd:    (data) => broadcastScreenEnd(data),
    });
  } else {
    await authenticate();
  }
}

// ---------------------------------------------------------------------------
// Authentication
//
// Always silent (interactive: false). This extension is force-installed on
// managed devices already signed into the school's Google account, so a
// token should be retrievable with no prompt at all. Using interactive mode
// here would do two things we don't want: chrome.identity's consent UI
// can't actually show from an unattended background call anyway (Chrome
// requires a user gesture), so it would just fail silently the same as
// today — and even if it could show, a student dismissing it would leave
// the device unmonitored with no way for that to get flagged. If silent
// auth fails, retry on the existing 1-minute alarm (see onAlarm) rather
// than ever surfacing a skippable prompt.
// ---------------------------------------------------------------------------
async function authenticate() {
  // No JWT yet (or it expired): if this device is also offline, sign-in
  // fails below and syncPolicy() never runs — release a timed-out lockdown
  // first so it can't outlive its session while the device can't sign in.
  await releaseExpiredCachedLockdown();

  let googleToken;
  try {
    googleToken = await getGoogleToken(false);
  } catch (err) {
    console.warn('[ClassHawk] Google sign-in unavailable:', err.message);
    return;
  }

  try {
    const { token, user } = await apiFetch('/extension/auth', {
      method: 'POST',
      jwt:    null,
      body:   { access_token: googleToken },
    });

    await storeAuth(token, user);
    await syncPolicy(token);
    await syncKeywords(token);
    await syncBranding();
    await connectSocket({
      jwt: token,
      onPolicyUpdated:   () => syncPolicy(),
      onScreenshotRequest: (trigger) => captureAndUpload({ trigger }),
      onLiveViewRequest: (data) => captureForLiveView(data?.size),
      onLockRequest:     (data) => lockScreen(data),
      onUnlockRequest:   () => unlockScreen(),
      onOpenTabRequest:  (data) => openTab(data?.url),
      onCloseTabRequest: (data) => closeTab(data?.tabId),
      onChatMessage:     (data) => broadcastChatMessage(data),
      onBroadcastFrame:  (data) => broadcastScreenFrame(data),
      onBroadcastEnd:    (data) => broadcastScreenEnd(data),
    });

    await apiFetch('/extension/register', {
      method: 'POST',
      jwt:    token,
      body:   { user_id: user.id },
    }).catch(() => {});

  } catch (err) {
    console.error('[ClassHawk] Auth failed:', err.message);
    await clearAuth();
  }
}

// ---------------------------------------------------------------------------
// Policy sync
// ---------------------------------------------------------------------------
async function syncPolicy(jwtOverride) {
  const jwt = jwtOverride || await getStoredJWT();
  if (!jwt) {
    await releaseExpiredCachedLockdown();
    return;
  }

  try {
    const policy = await followTest(await apiFetch(`/users/me/effective-policy${await isSchoolDevice() ? '?school_device=1' : ''}`, { jwt }));
    await forgetIfChanged(await getCachedPolicy(), policy);
    await chrome.storage.local.set({
      [POLICY_CACHE_KEY]:   policy,
      [POLICY_SYNC_TS_KEY]: Date.now(),
    });
    await enforcePolicy(policy);
    await applyLockdownState(policy);
    sendEvents();
    await openClassPages(policy);
    await checkOpenPages();
    chrome.runtime.sendMessage({ type: 'CG_POLICY_UPDATED', policy }).catch(() => {});
  } catch (err) {
    console.error('[ClassHawk] Policy sync failed:', err.message);
    // Offline: the cached copy may hold a lockdown whose end time has
    // passed while the device couldn't reach the server — don't keep
    // enforcing it.
    const cached = dropExpiredLockdown(await getCachedPolicy());
    if (cached) {
      await enforcePolicy(cached);
      await applyLockdownState(cached);
      await checkOpenPages();
    }
  }
}

// For paths that can't reach the server at all (no JWT, sign-in failing
// offline): if the cached policy is a lockdown whose end time has passed,
// swap it for its standard-mode fallback — cache included, so this happens
// once — and apply that. Anything else in the cache is left as it is.
async function releaseExpiredCachedLockdown() {
  const cached = await getCachedPolicy();
  const released = dropExpiredLockdown(cached);
  if (released === cached) return;
  await chrome.storage.local.set({ [POLICY_CACHE_KEY]: released });
  await enforcePolicy(released);
  await applyLockdownState(released);
  await checkOpenPages();
}

async function getCachedPolicy() {
  const data = await chrome.storage.local.get(POLICY_CACHE_KEY);
  return data[POLICY_CACHE_KEY] || null;
}

// ---------------------------------------------------------------------------
// Keyword sync — downloads blocked keyword list from server every 6 hours
// Content scripts read from chrome.storage.local to avoid needing a JWT.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Branding sync — fetches school logo/message from public API, cached 1 hour.
// No JWT required since /api/v1/branding is a public endpoint.
// ---------------------------------------------------------------------------
async function syncBranding() {
  const { [BRANDING_TS_KEY]: ts } = await chrome.storage.local.get(BRANDING_TS_KEY);
  if (ts && Date.now() - ts < 3_600_000) return; // 1 hour cache

  const serverUrl = await getServerUrl();
  if (!serverUrl) return;

  try {
    const res = await fetch(`${serverUrl}/api/v1/branding`);
    if (!res.ok) return;
    const branding = await res.json();
    await chrome.storage.local.set({
      [BRANDING_CACHE_KEY]: branding,
      [BRANDING_TS_KEY]:    Date.now(),
    });
  } catch {}
}

async function syncKeywords(jwtOverride) {
  const jwt = jwtOverride || await getStoredJWT();
  if (!jwt) return;

  try {
    const keywords = await apiFetch('/extension/keywords', { jwt });
    await chrome.storage.local.set({ [KEYWORDS_CACHE_KEY]: keywords });
    // Notify all content scripts that keywords updated
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      chrome.tabs.sendMessage(tab.id, { type: 'CG_KEYWORDS_UPDATED', keywords }).catch(() => {});
    }
  } catch (err) {
    console.warn('[ClassHawk] Keyword sync failed:', err.message);
  }
}

// ---------------------------------------------------------------------------
// Screenshot capture — called for teacher requests or content violations
// ---------------------------------------------------------------------------
// A flagged page is reported even when there can't be a picture: the tab was
// closed or is behind another one, or the picture couldn't be sent.
async function captureAndUpload({ trigger = 'manual', triggerDetail = null, tabId, siteReview, alertId, page } = {}) {
  const flagged = !siteReview && ['content_violation', 'risky_category'].includes(trigger);
  const jwt = await getStoredJWT();
  if (!jwt && !flagged) return;

  let sent = false;
  try {
    // Get the active tab if no specific tabId
    let targetTab;
    if (tabId) {
      targetTab = await chrome.tabs.get(tabId).catch(() => null);
    } else {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      targetTab = tab;
    }

    if (targetTab?.url?.startsWith('http')) page = { url: targetTab.url, title: targetTab.title || '', ...page };
    else if (!flagged) return;
    // The picture is always of the tab in front.
    if (!targetTab || ((flagged || alertId) && !targetTab.active)) throw new Error('the page is not in front');

    // captureVisibleTab requires the window context
    const windowId = targetTab.windowId;
    // This picture is stored, so nothing that may be explicit goes in it.
    const dataUrl  = await withImagesCovered(targetTab.id, await getCachedPolicy(),
      () => chrome.tabs.captureVisibleTab(windowId, { format: 'png' }));

    await apiFetch('/extension/screenshot', {
      method: 'POST',
      jwt,
      body: {
        data_url:       dataUrl,
        url:            page.url,
        title:          page.title || '',
        trigger,
        trigger_detail: triggerDetail,
        site_review:    siteReview,
        alert_id:       alertId,
      },
    });
    sent = true;
  } catch (err) {
    console.warn('[ClassHawk] No screenshot:', err.message);
  }
  if (!sent && flagged && page) {
    await sendAlert('/extension/screenshot', { data_url: null, url: page.url, title: page.title || '', trigger, trigger_detail: triggerDetail });
  }
}

// ---------------------------------------------------------------------------
// Signs of self-harm in what a student types or searches for. The rules are
// there only while the school has this turned on, and only for students.
// ---------------------------------------------------------------------------
const CONCERN_KEY = 'cg_concern';

// version: undefined when the server couldn't say, null when it is off.
async function followConcernRules(version, jwt) {
  if (version === undefined) return;
  const { [CONCERN_KEY]: saved } = await chrome.storage.local.get(CONCERN_KEY);
  if ((saved?.version || null) === version) return;
  if (!version) { await chrome.storage.local.remove(CONCERN_KEY); return; }
  const rules = await apiFetch('/extension/concern-rules', { jwt });
  if (rules?.version) await chrome.storage.local.set({ [CONCERN_KEY]: rules });
}

const searched = new Map(); // tab and words -> when
async function checkSearch({ tabId, frameId, url, documentLifecycle }) {
  if (frameId !== 0 || documentLifecycle === 'prerender') return;
  const words = searchIn(url);
  if (!words) return;
  const key = `${tabId} ${words}`;
  if (Date.now() - (searched.get(key) || 0) < 60_000) return;
  searched.set(key, Date.now());
  if (searched.size > 100) searched.delete(searched.keys().next().value);

  const { [CONCERN_KEY]: saved } = await chrome.storage.local.get(CONCERN_KEY);
  const found = saved && findConcern(compile(saved), words, 'search');
  // All of it, since a search is short and the rest of it tells staff more.
  if (found) await reportConcern({ source: 'search', text: words, url, tabId });
}

async function reportConcern({ source, text, url, title = '', tabId }) {
  const answer = await sendAlert('/extension/concern', { source, text, url, title });
  // A search page needs a moment to show.
  if (answer?.picture || answer?.message) {
    if (source === 'search') await new Promise(done => { setTimeout(done, 1500); });
  }
  if (answer?.picture) await captureAndUpload({ trigger: 'concern', alertId: answer.id, tabId });
  // After the picture, so that it isn't on it.
  if (answer?.message) await chrome.tabs.sendMessage(tabId, { type: 'CG_SHOW_SUPPORT', text: answer.message }, { frameId: 0 }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Live View capture — same chrome.tabs.captureVisibleTab() mechanism as
// captureAndUpload above, but posts to /extension/liveview-frame instead of
// /extension/screenshot: that endpoint relays the frame straight to whoever's
// watching and never writes it to disk or a database row. Deliberately a
// separate function rather than a flag on captureAndUpload, so the two
// storage paths (permanent + audited vs ephemeral) can never be mixed up by
// a future edit to one of them.
// ---------------------------------------------------------------------------
// size 'thumb' = the teacher's class thumbnail grid: downscaled so a whole
// class refreshing every few seconds stays a few KB per student per frame.
// Every frame also carries the list of open tabs (title/url only), so the
// viewer can see what else is open and close a specific tab by id.
const THUMB_MAX_WIDTH = 480;

async function captureForLiveView(size = 'full') {
  const jwt = await getStoredJWT();
  if (!jwt) {
    if (await findServer()) await authenticate();
    return;
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab || !tab.url?.startsWith('http')) return;

    let dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 60 });
    if (size === 'thumb') {
      dataUrl = await downscaleJpeg(dataUrl, THUMB_MAX_WIDTH, 0.5).catch(() => dataUrl);
    }

    const allTabs = await chrome.tabs.query({}).catch(() => []);
    const tabs = allTabs.map(t => ({
      id:       t.id,
      windowId: t.windowId,
      active:   t.id === tab.id,
      title:    t.title || '',
      url:      t.url || '',
    }));

    await apiFetch('/extension/liveview-frame', {
      method: 'POST',
      jwt,
      body: { data_url: dataUrl, url: tab.url, title: tab.title || '', size, tabs },
    });
  } catch (err) {
    console.error('[ClassHawk] Live View capture failed:', err.message);
  }
}

async function downscaleJpeg(dataUrl, maxWidth, quality) {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const scale  = Math.min(1, maxWidth / bitmap.width);
  const width  = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob  = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

// ---------------------------------------------------------------------------
// Alarms
// ---------------------------------------------------------------------------
async function onAlarm(alarm) {
  if (alarm.name === ALARM_POLICY_SYNC) {
    const jwt = await getStoredJWT();
    if (!jwt) {
      await authenticate();
    } else {
      await syncPolicy(jwt);
      await syncBranding();
      if (!isConnected()) {
        await connectSocket({
          jwt,
          onPolicyUpdated:   () => syncPolicy(),
          onScreenshotRequest: (trigger) => captureAndUpload({ trigger }),
      onLiveViewRequest: (data) => captureForLiveView(data?.size),
          onLockRequest:     (data) => lockScreen(data),
          onUnlockRequest:   () => unlockScreen(),
          onOpenTabRequest:  (data) => openTab(data?.url),
          onCloseTabRequest: (data) => closeTab(data?.tabId),
          onChatMessage:     (data) => broadcastChatMessage(data),
      onBroadcastFrame:  (data) => broadcastScreenFrame(data),
      onBroadcastEnd:    (data) => broadcastScreenEnd(data),
        });
      }
    }
  } else if (alarm.name === ALARM_HEARTBEAT) {
    await sendHeartbeat();
    await sendHits(); // any the server couldn't be reached for
  } else if (alarm.name === ALARM_KEYWORD_SYNC) {
    await syncKeywords();
  }
}

// ---------------------------------------------------------------------------
// Tab monitoring
// ---------------------------------------------------------------------------
// chrome.tabs.onRemoved gives a tabId but no URL — and the service worker can
// be suspended between a tab's last update and its close, wiping any plain
// in-memory map — so the last-known url/title per tab is kept in
// chrome.storage.session, which survives a service worker restart within
// the same browser session (unlike a JS variable) but still clears on
// browser close (unlike chrome.storage.local, which would leak forever).
async function rememberTab(tabId, url, title) {
  await chrome.storage.session.set({ [`cg_tab_${tabId}`]: { url, title } });
}
async function forgetTab(tabId) {
  await chrome.storage.session.remove(`cg_tab_${tabId}`);
}

// The downloaded blocklists and categories (lib/siteLists.js).
function checkSiteLists({ tabId, frameId, url, documentLifecycle }) {
  if (frameId !== 0 || documentLifecycle === 'prerender' || !url.startsWith('http')) return;
  getCachedPolicy()
    .then(policy => checkOpening({ tabId, url }, policy, () => enforcePolicy(policy).then(checkOpenPages)))
    .catch(() => {}); // no answer from the server
}

// For the block page, when the rule that sent it there couldn't pass it on.
async function rememberAddress({ tabId, url, documentLifecycle }) {
  if (!url.startsWith('http') || documentLifecycle === 'prerender') return;
  await chrome.storage.session.set({ [`cg_address_${tabId}`]: url.slice(0, 2000) });
}

// Passive mode and dry run: another filter may stop this page before it opens,
// so the server hears about it now and works out what ClassGuard would do.
async function reportAttempt({ url, documentLifecycle }) {
  if (!url.startsWith('http') || documentLifecycle === 'prerender') return;
  if (!(await getCachedPolicy())?.dryRun) return;
  const jwt = await getStoredJWT();
  if (jwt) await apiFetch('/extension/attempt', { method: 'POST', jwt, body: { url: url.slice(0, 2000) } });
}

// dns-engine can never see this — a navigation straight to a literal IP
// never triggers a DNS query. onBeforeNavigate fires with the *original*
// target URL before any DNR redirect/block takes effect, which onTabUpdated
// (above/below) can't guarantee once rules.js's own redirect rule rewrites
// the tab to blocked.html. Reports immediately rather than waiting to see
// what DNR actually does, since the same cached policy that decides this
// here is exactly what rules.js built its DNR rules from — both reach the
// same answer from the same input, deterministically.
async function onBeforeNavigate(details) {
  if (details.frameId !== 0) return; // top-level navigations only
  reportAttempt(details).catch(() => {});
  rememberAddress(details).catch(() => {});
  checkSiteLists(details);

  const ipFamily = classifyPublicIpLiteral(details.url);
  if (!ipFamily) return; // not a public IP literal — nothing to report

  const jwt = await getStoredJWT();
  if (!jwt) return;

  const policy  = await getCachedPolicy();
  if (policy?.staff) return;
  const blocked = policy?.block_direct_ip === true;

  apiFetch('/extension/tab-event', {
    method: 'POST',
    jwt,
    body: { url: details.url, title: '', is_direct_ip: true, blocked },
  }).catch(() => {});
}

// SafeSearch / AI Overviews / AI Mode / Lens: moves the tab to the allowed
// version of a search page when the request rules didn't already.
async function checkSearchUrl({ tabId, frameId, url }) {
  if (frameId !== 0) return;
  const fixed = fixSearchUrl(url, await getCachedPolicy());
  if (!fixed) return;
  await chrome.tabs.update(tabId, {
    url: fixed.startsWith('/') ? chrome.runtime.getURL(fixed) : fixed,
  }).catch(() => {}); // tab already closed
}

// Anyone who isn't a student. The server wouldn't save what they open either.
const isStaff = async () => (await getCachedPolicy())?.staff === true;

async function onTabUpdated(tabId, changeInfo, tab) {
  if (changeInfo.status !== 'complete') return;
  if (!tab.url || !tab.url.startsWith('http')) return;

  const jwt = await getStoredJWT();
  if (!jwt) return;
  if (await isStaff()) return; // what staff open isn't reported

  // The backend may ask for a screenshot right here — a proactive
  // ("risky_category") check on the domain itself, independent of the
  // in-page keyword scanner, for content that scanner can't see (images,
  // or pages on domains we've never categorized yet).
  apiFetch('/extension/tab-event', {
    method: 'POST',
    jwt,
    body: { url: tab.url, title: tab.title || '' },
  }).then((res) => {
    if (res?.requestScreenshot) {
      captureAndUpload({ trigger: 'risky_category', triggerDetail: res.riskCategory, tabId });
    }
    if (typeof res?.inActiveLesson === 'boolean') {
      updateLessonState(res.inActiveLesson);
    }
    if (res?.blockSite) rememberBlocked(res.blockSite).catch(() => {});
    return handleSiteReply(tabId, res, {
      capture:   (host, slug) => captureAndUpload({ trigger: 'risky_category', triggerDetail: slug, tabId, siteReview: host }),
      onBlocked: () => syncPolicy(),
    });
  }).catch(() => {});
  rememberTab(tabId, tab.url, tab.title || '').catch(() => {});

  // Push current keywords to the newly loaded tab
  const data = await chrome.storage.local.get(KEYWORDS_CACHE_KEY);
  if (data[KEYWORDS_CACHE_KEY]) {
    chrome.tabs.sendMessage(tabId, {
      type:     'CG_KEYWORDS_UPDATED',
      keywords: data[KEYWORDS_CACHE_KEY],
    }).catch(() => {});
  }
}

async function onTabRemoved(tabId) {
  chrome.storage.session.remove(`cg_address_${tabId}`).catch(() => {});
  const jwt = await getStoredJWT();
  if (!jwt) return;

  const data = await chrome.storage.session.get(`cg_tab_${tabId}`);
  const last = data[`cg_tab_${tabId}`];
  forgetTab(tabId).catch(() => {});
  if (!last?.url) return; // never tracked (e.g. a non-http tab) — nothing to report

  apiFetch('/extension/tab-event', {
    method: 'POST',
    jwt,
    body: { url: last.url, title: last.title || '', event: 'closed' },
  }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Remote device commands — lock/unlock screen, open/close tab
// ---------------------------------------------------------------------------
async function lockScreen(data) {
  // Back-compat: pre-focus-lock callers passed a bare message string.
  const { message = null, lockedBy = null, targetPath = null, allowPulse = false, again = false } =
    typeof data === 'string' ? { message: data } : (data || {});

  // Sent once more in case this device missed it
  if (again && (await chrome.storage.local.get('cg_locked')).cg_locked?.allowPulse) return;

  // ClassPulse focus lock: exemptOrigin lets the content script leave the
  // session page (/pulse/<code>) usable while every other tab gets the
  // overlay — locking that page too would block the questions themselves.
  const serverUrl = allowPulse ? await getServerUrl() : null;
  const exemptOrigin = serverUrl ? new URL(serverUrl).origin : null;

  const lockState = { id: crypto.randomUUID(), message, lockedBy, allowPulse, exemptOrigin };
  await chrome.storage.local.set({ cg_locked: lockState });

  // Put the student on the session page before locking. The policy comes first:
  // without it a class that allows only some websites blocks the page, and a
  // lesson that starts locked would open twice.
  if (targetPath && serverUrl) {
    await syncPolicy();
    await showTab(serverUrl.replace(/\/$/, '') + targetPath);
  }

  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    chrome.tabs.sendMessage(tab.id, { type: 'CG_LOCK_SCREEN', ...lockState }).catch(() => {});
  }
  await holdLock(createTab);
}

async function unlockScreen() {
  await chrome.storage.local.remove('cg_locked');
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    chrome.tabs.sendMessage(tab.id, { type: 'CG_UNLOCK_SCREEN' }).catch(() => {});
  }
  await holdLock(createTab);
}

// A staff member typed their code on the lock screen (pages/lock.js). Only the
// server can tell whether it's right, so this needs a connection.
async function teacherOverride(code) {
  const { cg_locked: lock } = await chrome.storage.local.get('cg_locked');
  const jwt = await getStoredJWT();
  if (!jwt) return { error: 'This device isn\'t signed in to ClassHawk. Unlock it from the class page.' };
  let res;
  try {
    const { os } = await chrome.runtime.getPlatformInfo();
    res = await fetch(`${await getServerUrl()}/api/v1/extension/override`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body:    JSON.stringify({ code, os }),
    });
  } catch {
    return { error: 'Can\'t reach your school\'s ClassHawk server. Check the internet connection.' };
  }
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) return { error: answer.error || 'That didn\'t work. Unlock it from the class page.' };
  // A code ends one lock. Another teacher may have locked it again since.
  const { cg_locked: now } = await chrome.storage.local.get('cg_locked');
  if (now?.id === lock?.id) await unlockScreen();
  return { ok: true };
}

async function openTab(url) {
  // A student who is brought back to a ClassPulse lesson has it open already
  if (url && new URL(url).pathname.startsWith('/pulse/')) return showTab(url);
  await createTab(url ? { url } : {});
}

// tabId (from a Live View frame's tabs list) closes that tab; without one,
// the active tab closes, as before.
async function closeTab(tabId) {
  if (Number.isInteger(tabId)) {
    await chrome.tabs.remove(tabId).catch(() => {});
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
}

// ---------------------------------------------------------------------------
// Chat — the floating widget lives in every tab's content script, so a new
// message needs to reach all of them, same broadcast pattern as lockScreen().
// ---------------------------------------------------------------------------
async function broadcastChatMessage(data) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    chrome.tabs.sendMessage(tab.id, { type: 'CG_CHAT_MESSAGE', ...data }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Screen broadcasting — same broadcast-to-all-tabs pattern as chat/lock.
// ---------------------------------------------------------------------------
async function broadcastScreenFrame(data) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    chrome.tabs.sendMessage(tab.id, { type: 'CG_BROADCAST_FRAME', ...data }).catch(() => {});
  }
}

async function broadcastScreenEnd(data) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    chrome.tabs.sendMessage(tab.id, { type: 'CG_BROADCAST_END', ...data }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Raise hand — piggybacks on /tab-event's response (see onTabUpdated above)
// rather than a separate polling endpoint, since tab-event already fires on
// every navigation. Only broadcasts to tabs when the state actually changes,
// so a routine navigation inside the same active lesson doesn't re-message
// every tab on every page load. chrome.storage.local (not an in-memory
// variable) so a fresh tab's content script can read the current state
// immediately on load, same reasoning as cg_locked.
// ---------------------------------------------------------------------------
async function updateLessonState(inActiveLesson) {
  const { cg_in_lesson: prev } = await chrome.storage.local.get('cg_in_lesson');
  if (prev === inActiveLesson) return;
  await chrome.storage.local.set({ cg_in_lesson: inActiveLesson });
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    chrome.tabs.sendMessage(tab.id, { type: 'CG_LESSON_STATE', inActiveLesson }).catch(() => {});
  }
}

async function raiseHand() {
  const jwt = await getStoredJWT();
  if (!jwt) return { ok: false };
  return apiFetch('/extension/raise-hand', { method: 'POST', jwt }).catch(() => ({ ok: false }));
}

// ---------------------------------------------------------------------------
// Chat attachment download — chrome.downloads.download() only supports
// plain URLs, no request body/response handling, but it DOES support
// custom request headers (since Chrome 91), which is enough to attach the
// same Bearer JWT apiFetch() uses. Simpler and more robust than fetching
// the file into memory in the service worker just to hand it back out
// again as a blob URL.
// ---------------------------------------------------------------------------
async function downloadChatAttachment(messageId, filename) {
  const jwt = await getStoredJWT();
  if (!jwt) return { ok: false };
  const base = await getServerUrl();
  try {
    await chrome.downloads.download({
      url: `${base}/api/v1/chat/messages/${messageId}/attachment`,
      filename: filename || undefined,
      headers: [{ name: 'Authorization', value: `Bearer ${jwt}` }],
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// ---------------------------------------------------------------------------
// Heartbeat
// ---------------------------------------------------------------------------
async function sendHeartbeat() {
  // Also without a connection or sign-in: it's sent once there is one.
  await recordScreenTime().catch(() => {});
  const jwt = await getStoredJWT();
  if (!jwt) return;

  try {
    const screenTime = await screenTimeToSend();
    const reply = await apiFetch('/extension/heartbeat', {
      method: 'POST',
      jwt,
      body: {
        socket: isConnected(),
        screen_time: screenTime,
        device_id:   await deviceId(),
        extension_version: chrome.runtime.getManifest().version,
      },
    });
    await screenTimeSent(screenTime, reply);
    await setAiChatRecording(reply?.record_ai_chats === true);
    await followConcernRules(reply?.concern_rules, jwt).catch(() => {});
    await flushAlerts();
    await showUnblockAnswers(reply?.unblock_answers);
    if (await followServer(reply?.addresses)) await onNewAddress();
  } catch (err) {
    // An error from the server is an answer.
    if (!err.status && await findServer()) await onNewAddress();
  }
}

// The live connection is made again by the next policy sync, within a minute.
async function onNewAddress() {
  disconnectSocket();
  await syncPolicy();
  await sendHeartbeat();
}

// Whether AI chats are recorded for this person. content/ai-chat.js watches
// this value.
async function setAiChatRecording(on) {
  const { cg_ai_chat: was } = await chrome.storage.local.get('cg_ai_chat');
  if (was !== on) await chrome.storage.local.set({ cg_ai_chat: on });
  await (on ? flushAiTurns() : clearAiTurns());
}

// The block page reports a try. If the server no longer blocks a site that was
// only remembered here, such as after someone allowed it, the page opens after all.
async function blockedVisit({ url, reason }, tab) {
  // For staff only the website, which is counted and not saved.
  const reply = await (await isStaff()
    ? apiFetch('/extension/staff-blocked', { method: 'POST', body: { url: `${new URL(url).origin}/` } })
    : apiFetch('/extension/tab-event', {
      method: 'POST',
      body: { url: String(url).slice(0, 2000), blocked: true, block_reason: reason },
    }));
  if (reply?.stillBlocked === false && await forgetBlocked(new URL(url).hostname)) {
    await syncPolicy();
    await chrome.tabs.update(tab.id, { url });
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Message handler (popup / content scripts ↔ service worker)
// ---------------------------------------------------------------------------
// Goes on to the page a code was typed for. The address comes from the block
// page, so only a web page of the site that the code opened is accepted.
async function openSiteOfCode(tabId, url, domain) {
  let page = null;
  try { page = new URL(url); } catch { /* the site's first page, then */ }
  const onSite = page && ['http:', 'https:'].includes(page.protocol)
    && (page.hostname === domain || page.hostname.endsWith(`.${domain}`));
  await chrome.tabs.update(tabId, { url: onSite ? page.href : `https://${domain}/` }).catch(() => {});
}

async function handleMessage(msg, sender) {
  switch (msg.type) {
    // ClassPulse auto-join: hands the student's JWT to ClassGuard's own
    // /pulse/<code> join page so a managed device joins a session with zero
    // sign-in friction. Strictly gated on the sender being that exact page
    // on the configured server origin — sender.url is set by Chrome, not the
    // page, so a lookalike page on another host can't request it.
    case 'CG_GET_PULSE_AUTH': {
      if (!sender?.url) return { token: null };
      try {
        const sen = new URL(sender.url);
        if (!(await getServerOrigins()).includes(sen.origin) || !sen.pathname.startsWith('/pulse/')) {
          return { token: null };
        }
      } catch {
        return { token: null };
      }
      const jwt = await getStoredJWT();
      return { token: jwt || null };
    }

    case 'CG_GET_STATUS': {
      const [jwt, user, policy, tsData] = await Promise.all([
        getStoredJWT(),
        getStoredUser(),
        getCachedPolicy(),
        chrome.storage.local.get(POLICY_SYNC_TS_KEY),
      ]);
      return {
        authenticated:   !!jwt,
        user,
        policy,
        socketConnected: isConnected(),
        policySyncedAt:  tsData[POLICY_SYNC_TS_KEY] || null,
        version:         chrome.runtime.getManifest().version,
      };
    }

    case 'CG_FORCE_SYNC': {
      await syncPolicy();
      return { ok: true };
    }

    // The DNS block page (frontend/public/blocked-dns.html) asks the content
    // script to submit an unblock request on its behalf, via this handler —
    // never the page's own fetch(). apiFetch attaches the real student JWT
    // automatically (default behavior, same as every other call here), so
    // the backend can verify student_id cryptographically instead of trusting
    // a typed name/email. A student editing the page's own JS can't forge
    // this: the JWT itself never leaves the extension's trusted contexts.
    case 'CG_SUBMIT_UNBLOCK_REQUEST': {
      const { domain, reason } = msg;
      try {
        const result = await apiFetch('/unblock-requests', {
          method: 'POST',
          body:   { domain, reason },
        });
        return { ok: true, request: result };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    }

    // Content script detected a keyword match — capture screenshot
    case 'CG_KEYWORD_VIOLATION': {
      const { keyword, category, tabId } = msg;
      const detail = `keyword:${keyword} (${category})`;
      const page = { url: sender?.tab?.url || msg.url, title: sender?.tab?.title || msg.title };
      // With the newer checks on, these words on a page are only noted.
      if (category === 'self_harm' && (await chrome.storage.local.get(CONCERN_KEY))[CONCERN_KEY]) {
        await reportConcern({ source: 'page', text: keyword, ...page, tabId: sender?.tab?.id });
        return { ok: true };
      }
      captureAndUpload({
        page,
        trigger:       'content_violation',
        triggerDetail: detail,
        tabId:         sender?.tab?.id || tabId,
      }).catch(() => {});

      // Send a notice back to the content script
      if (sender?.tab?.id) {
        chrome.tabs.sendMessage(sender.tab.id, {
          type:  'CG_SHOW_NOTICE',
          text:  'This content has been flagged and a screenshot has been captured.',
          level: 'warning',
        }).catch(() => {});
      }
      return { ok: true };
    }

    // Content script requesting keyword list
    case 'CG_GET_KEYWORDS': {
      const data = await chrome.storage.local.get(KEYWORDS_CACHE_KEY);
      return { keywords: data[KEYWORDS_CACHE_KEY] || [] };
    }

    // YouTube filter content script requesting video category
    // Proxied through service worker so the JWT stays in the background context
    case 'CG_YT_GET_CATEGORY': {
      const { videoId } = msg;
      if (!videoId) return { categoryId: null };
      const jwt = await getStoredJWT();
      if (!jwt) return { categoryId: null };
      try {
        const data = await apiFetch(`/youtube/video-info?id=${encodeURIComponent(videoId)}`, { jwt });
        const video = Array.isArray(data) ? data[0] : data;
        return { categoryId: video?.categoryId ?? null };
      } catch {
        return { categoryId: null };
      }
    }

    // A page asks as it opens whether it may be seen.
    case 'CG_CHECK_PAGE':
      if (!sender?.tab || sender.frameId !== 0) return { reason: null };
      return await checkPage({ id: sender.tab.id, url: sender.url });

    case 'CG_BLOCKED_VISIT':
      if (!sender?.url?.startsWith(chrome.runtime.getURL('/blocked.html'))) return { ok: false };
      return blockedVisit(msg, sender.tab);

    case 'CG_BLOCKED_ADDRESS': {
      const key = `cg_address_${sender?.tab?.id}`;
      return { url: (await chrome.storage.session.get(key))[key] || null };
    }

    // The page waited, because too many websites opened at once (lib/siteLists.js).
    case 'CG_OPEN_AGAIN': {
      const key = `cg_address_${sender?.tab?.id}`;
      const url = (await chrome.storage.session.get(key))[key];
      if (url) await chrome.tabs.update(sender.tab.id, { url });
      return { ok: !!url };
    }

    // Student requests a blocked domain be unblocked
    case 'CG_REQUEST_UNBLOCK': {
      const { domain, reason } = msg;
      const jwt = await getStoredJWT();
      const serverUrl = await getServerUrl();
      if (!serverUrl) return { error: 'Server not configured' };
      try {
        const res = await fetch(`${serverUrl}/api/v1/${await isStaff() ? 'extension/staff-request' : 'unblock-requests'}`, {
          method:  'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
          },
          body: JSON.stringify({ domain, reason }),
        });
        return await res.json();
      } catch (e) {
        return { error: e.message };
      }
    }

    case 'CG_TEACHER_OVERRIDE':
      return await teacherOverride(msg.code);

    // Student enters an override code from the block page
    case 'CG_VERIFY_OVERRIDE': {
      const { code, domain, url } = msg;
      const jwt = await getStoredJWT();
      const serverUrl = await getServerUrl();
      if (!serverUrl) return { valid: false, error: 'Server not configured' };
      try {
        const res = await fetch(`${serverUrl}/api/v1/override-codes/verify`, {
          method:  'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
          },
          body: JSON.stringify({ code, domain }),
        });
        const data = await res.json();
        if (data.valid && data.expires_at) {
          // Store override so next enforcePolicy call includes an allow rule
          const { cg_overrides = [] } = await chrome.storage.local.get('cg_overrides');
          cg_overrides.push({ domain: data.domain || domain, expires_at: data.expires_at });
          await chrome.storage.local.set({ cg_overrides });
          // Re-enforce policy immediately with new override rule included
          await syncPolicy();
          if (sender.tab && !sender.frameId) await openSiteOfCode(sender.tab.id, url, data.domain || domain);
        }
        return data;
      } catch (e) {
        return { valid: false, error: e.message };
      }
    }

    // Chat — content script never calls the backend directly (same rule as
    // every other extension API call), it proxies through here so the JWT
    // stays in the background context.
    case 'CG_CHAT_GET_THREADS': {
      const jwt = await getStoredJWT();
      if (!jwt) return { threads: [] };
      try {
        return { threads: await apiFetch('/chat/threads', { jwt }) };
      } catch (e) {
        return { threads: [], error: e.message };
      }
    }

    case 'CG_CHAT_GET_MESSAGES': {
      const { threadId } = msg;
      const jwt = await getStoredJWT();
      if (!jwt || !threadId) return { messages: [] };
      try {
        return { messages: await apiFetch(`/chat/threads/${threadId}/messages`, { jwt }) };
      } catch (e) {
        return { messages: [], error: e.message };
      }
    }

    case 'CG_CHAT_SEND_MESSAGE': {
      const { threadId, body } = msg;
      const jwt = await getStoredJWT();
      if (!jwt || !threadId || !body) return { error: 'Missing threadId or body' };
      try {
        return await apiFetch(`/chat/threads/${threadId}/messages`, {
          method: 'POST', jwt, body: { body },
        });
      } catch (e) {
        return { error: e.message };
      }
    }

    case 'CG_CHAT_MARK_READ': {
      const { threadId } = msg;
      const jwt = await getStoredJWT();
      if (!jwt || !threadId) return { ok: false };
      try {
        return await apiFetch(`/chat/threads/${threadId}/read`, { method: 'PATCH', jwt });
      } catch (e) {
        return { ok: false, error: e.message };
      }
    }

    case 'CG_CHECK_IMAGE':
      return await checkImage(msg, sender, await getCachedPolicy());

    case 'CG_ASK_PICTURES':
      return await askForPictures(msg, sender);

    case 'CG_CONCERN':
      if (!sender?.tab) return { ok: false };
      await reportConcern({ source: 'typed', text: String(msg.text).slice(0, 1000), url: sender.tab.url, title: sender.tab.title, tabId: sender.tab.id });
      return { ok: true };

    case 'CG_AI_CHAT':
      await queueAiTurn(msg.turn);
      return { ok: true };

    case 'CG_RAISE_HAND':
      return await raiseHand();

    case 'CG_CHAT_DOWNLOAD_ATTACHMENT':
      return await downloadChatAttachment(msg.messageId, msg.filename);

    default:
      return { error: 'Unknown message type' };
  }
}
