// Thin REST client for the ClassGuard backend API.
// Works in both service workers and page contexts.

/* global __BACKEND_URL__ */

// Resolve server URL from Google Admin managed storage at runtime.
// Falls back to the build-time __BACKEND_URL__ constant so local/dev builds still work.
let _resolvedBase = null;

const tidy = (url) => (url || '').replace(/\/$/, '');

async function configuredUrl() {
  try {
    const managed = await chrome.storage.managed.get(['serverUrl']);
    return tidy(managed.serverUrl || __BACKEND_URL__);
  } catch {
    // chrome.storage.managed throws in dev / unpacked extension without a managed schema
    return tidy(__BACKEND_URL__);
  }
}

// While a school changes the address of its ClassHawk, the server says with each
// heartbeat which one to use (backend/src/services/siteMove.js). What it said holds
// only for the address in Google Admin that it was heard at: once that leads to
// another ClassHawk, it is forgotten.
//   cg_addresses: { from, main, all: [main, other] }
const ADDRESSES = 'cg_addresses';
async function toldAddresses(configured) {
  const { [ADDRESSES]: told } = await chrome.storage.local.get(ADDRESSES).catch(() => ({}));
  return told && (told.from === configured || told.all.includes(configured)) ? told : null;
}

export async function getServerUrl() {
  if (_resolvedBase) return _resolvedBase;
  const configured = await configuredUrl();
  _resolvedBase = (await toldAddresses(configured))?.main || configured;
  return _resolvedBase;
}

/** Every address of the server: during a change of address there are two. */
export async function getServerOrigins() {
  const told = await toldAddresses(await configuredUrl());
  return [...new Set([await getServerUrl(), ...(told?.all || [])])].map(u => { try { return new URL(u).origin; } catch { return null; } }).filter(Boolean);
}

// Is ClassHawk there? A page that only looks like an answer, such as the sign-in of
// a hotel's Wi-Fi, doesn't count.
async function answers(base) {
  try {
    const res = await fetch(`${base}/api/v1/extension/managed-config`, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    return res.ok && typeof (await res.json()).version === 'string';
  } catch { return false; }
}

/** What the server said with a heartbeat. True when Chrome now uses another address. */
export async function followServer(addresses) {
  if (!Array.isArray(addresses) || addresses.length < 2) return false;
  const all = addresses.map(tidy).filter(u => { try { return new URL(u).protocol === 'https:' && new URL(u).origin === u; } catch { return false; } });
  const [main] = all;
  const was = await getServerUrl();
  if (all.length !== addresses.length || (main !== was && !await answers(main))) return false;
  await chrome.storage.local.set({ [ADDRESSES]: { from: await configuredUrl(), main, all } });
  _resolvedBase = main;
  return main !== was;
}

/** The server can't be reached: is it at its other address? True when it is. */
export async function findServer() {
  const was = await getServerUrl();
  const configured = await configuredUrl();
  const told = await toldAddresses(configured);
  if (!told || await answers(was)) return false;
  for (const base of new Set([configured, ...told.all])) {
    if (base === was || !await answers(base)) continue;
    await chrome.storage.local.set({ [ADDRESSES]: { ...told, main: base, all: [...new Set([base, ...told.all])] } });
    _resolvedBase = base;
    return true;
  }
  return false;
}

/**
 * @param {string} path   e.g. '/extension/auth'
 * @param {object} opts
 * @param {string} [opts.method]
 * @param {string|null} [opts.jwt]    — pass null to skip Authorization header
 * @param {object} [opts.body]
 */
export async function apiFetch(path, { method = 'GET', jwt = undefined, body, signal } = {}) {
  const base    = await getServerUrl();
  const headers = { 'Content-Type': 'application/json' };

  if (jwt !== null) {
    const token = jwt || (await getJWT());
    if (token) headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers,
    signal,
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw Object.assign(new Error(`API ${method} ${path} → ${res.status}: ${detail}`), { status: res.status });
  }

  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : null;
}

// Lazy import to avoid circular deps — service-worker imports both api.js and auth.js
async function getJWT() {
  const { getStoredJWT } = await import('./auth.js');
  return getStoredJWT();
}
