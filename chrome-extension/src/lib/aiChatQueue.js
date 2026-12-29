// AI chat turns on their way to the server. Kept in session storage, which is
// memory only, so a chat is never written to the computer's disk, and one the
// server couldn't take is tried again with the next heartbeat.
import { apiFetch } from './api.js';
import { getStoredJWT } from './auth.js';

const KEY = 'cg_ai_queue';
const MAX = 100;

// One change at a time, so two tabs can't overwrite each other's turns.
let chain = Promise.resolve();
const inOrder = (fn) => (chain = chain.then(fn, fn));

const load = async () => (await chrome.storage.session.get(KEY))[KEY] || [];
const save = (turns) => chrome.storage.session.set({ [KEY]: turns });

export function queueAiTurn(turn) {
  return inOrder(async () => {
    const turns = (await load()).filter(t => t.turn_id !== turn.turn_id);
    await save([...turns, turn].slice(-MAX));
    await flush();
  });
}

export const flushAiTurns = () => inOrder(flush);

export const clearAiTurns = () => inOrder(() => save([]));

async function flush() {
  let turns = await load();
  const jwt = turns.length ? await getStoredJWT() : null;
  if (!jwt) return;
  while (turns.length) {
    try {
      await apiFetch('/extension/ai-chat', { method: 'POST', jwt, body: turns[0] });
    } catch (err) {
      // Refused for good: drop it. Anything else (offline, busy, signed out)
      // waits.
      if (!/→ (400|404|413):/.test(err.message)) return;
    }
    turns = turns.slice(1);
    await save(turns);
  }
}
