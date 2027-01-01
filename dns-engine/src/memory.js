// What the DNS engine still knows when a part of the server is down.
const axios  = require('axios');
const redis  = require('./redis');
const config = require('./config');

const RETRY_SECONDS = 15;

const api = (path, params) => axios.get(`${config.backend.url}/api/v1${path}`, {
  params, headers: { 'x-internal-secret': config.backend.internalSecret }, timeout: 2000,
}).then(r => r.data);

// key -> { raw, value, until, failed }
const kept     = new Map();
const fetching = new Map();

// Asks the backend once, however many lookups are waiting for the answer. Keeps
// it in Redis for `ttl` seconds, and as the last known one for when the backend
// is down. → undefined when the backend didn't answer.
function refresh(key, ttl, load) {
  if (fetching.has(key)) return fetching.get(key);
  const work = (async () => {
    try {
      const value = await load();
      const raw   = JSON.stringify(value);
      kept.set(key, { raw, value, until: Date.now() + ttl * 1000 });
      await Promise.all([redis.set(key, raw, 'EX', ttl), redis.set(`${key}:last`, raw)]).catch(() => {});
      return value;
    } catch {
      const mine = kept.get(key);
      if (mine) Object.assign(mine, { failed: true, until: Date.now() + RETRY_SECONDS * 1000 });
      return undefined;
    }
  })().finally(() => fetching.delete(key));
  fetching.set(key, work);
  return work;
}

/**
 * A setting or policy from the backend. While the backend or Redis is down,
 * the last known one is used for as long as it takes.
 * → null when there has never been one. Callers must not change the result.
 */
async function keep(key, ttl, load) {
  let raw = null, redisDown = false;
  try { raw = await redis.get(key); } catch { redisDown = true; }
  const mine = kept.get(key);

  if (raw) {
    if (mine?.raw === raw) { mine.failed = false; return mine.value; }
    try {
      const value = JSON.parse(raw);
      kept.set(key, { raw, value, until: 0 });
      return value;
    } catch { /* not readable: ask the backend */ }
  }
  // Nobody waits for a backend or a Redis that is known to be away.
  if (mine && (redisDown || mine.failed)) {
    if (Date.now() >= mine.until) refresh(key, ttl, load);
    return mine.value;
  }

  const fresh = await refresh(key, ttl, load);
  if (fresh !== undefined) return fresh;
  if (kept.has(key)) return kept.get(key).value;
  const last = await redis.get(`${key}:last`).catch(() => null);
  try {
    const value = JSON.parse(last);
    if (value === null) return null;
    kept.set(key, { raw: last, value, failed: true, until: Date.now() + RETRY_SECONDS * 1000 });
    return value;
  } catch { return null; }
}

// Remembers the newest `size` things for `ms`, for when Redis can't be asked.
function recent(size, ms) {
  const map = new Map();
  return {
    set(key, value) {
      map.delete(key);
      map.set(key, { value, until: Date.now() + ms });
      if (map.size > size) map.delete(map.keys().next().value);
    },
    delete: (key) => map.delete(key),
    // → undefined when it isn't known, or is too old to go by.
    get(key) {
      const entry = map.get(key);
      return entry && Date.now() < entry.until ? entry.value : undefined;
    },
  };
}

module.exports = { api, keep, recent };
