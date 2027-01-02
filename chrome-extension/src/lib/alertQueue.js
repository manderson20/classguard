// Safety alerts on their way to the server. The alert goes first and its picture
// follows, so that a picture that can't be taken doesn't cost the alert. What the
// server couldn't take waits in session storage, which is memory only, and is
// tried again with each heartbeat.
import { apiFetch } from './api.js';
import { getStoredJWT, getStoredUser } from './auth.js';

const KEY = 'cg_alert_queue';
const MAX = 50;

// One change at a time, so that two tabs can't overwrite each other's alerts.
let chain = Promise.resolve();
const inOrder = (fn) => (chain = chain.then(fn, fn));

const load = async () => (await chrome.storage.session.get(KEY))[KEY] || [];
const save = (alerts) => chrome.storage.session.set({ [KEY]: alerts });

// Too many, or a server that is busy or can't be reached, can be tried again.
const refused = (err) => err.status >= 400 && err.status < 500 && ![401, 408, 429].includes(err.status);

const who = async () => (await getStoredUser())?.id || null;

/** Sends it now, or keeps it for later. Returns the server's answer, or null. */
export async function sendAlert(path, body) {
  const user = await who(); // before the sign-in may turn out to be over
  const jwt = await getStoredJWT();
  try {
    if (jwt) return await apiFetch(path, { method: 'POST', jwt, body });
  } catch (err) {
    if (refused(err)) return null;
  }
  await inOrder(async () => save([...await load(), { path, body, user }].slice(-MAX)));
  return null;
}

export const flushAlerts = () => inOrder(async () => {
  const jwt = await getStoredJWT();
  const user = await who();
  // Somebody else's, after a change of account, isn't sent under this name.
  let alerts = (await load()).filter(a => a.user === user || !a.user);
  if (!jwt) return;
  while (alerts.length) {
    try {
      await apiFetch(alerts[0].path, { method: 'POST', jwt, body: alerts[0].body });
    } catch (err) {
      if (!refused(err)) break;
    }
    alerts = alerts.slice(1);
  }
  await save(alerts);
});
