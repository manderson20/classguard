const axios  = require('axios');
const { pool } = require('../db');
const { retryDelayMs } = require('./fleetSyncLogic');

// Snipe-IT's API allows 120 requests/minute per token by default and answers
// 429 beyond that. Every request from this process is spaced at least
// MIN_INTERVAL_MS apart (shared across clients, since getClient() builds a new
// axios instance per call), and a 429 is retried after Retry-After.
const MIN_INTERVAL_MS = parseInt(process.env.SNIPEIT_MIN_REQUEST_INTERVAL_MS, 10) || 550;
const MAX_429_RETRIES = 6;
let nextSlotAt = 0;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function waitForSlot() {
  const now  = Date.now();
  const at   = Math.max(now, nextSlotAt);
  nextSlotAt = at + MIN_INTERVAL_MS;
  if (at > now) await sleep(at - now);
}

async function getConfig() {
  const { rows } = await pool.query(
    `SELECT key, value FROM settings WHERE key IN
       ('snipeit_url','snipeit_token','snipeit_client_id','snipeit_client_secret','snipeit_mac_fields')`
  );
  const cfg = Object.fromEntries(rows.map(r => [r.key, r.value]));
  let macFields = [];
  try { macFields = JSON.parse(cfg.snipeit_mac_fields || '[]'); } catch { /* ignore */ }
  return {
    url:          process.env.SNIPEIT_URL           || cfg.snipeit_url           || null,
    token:        process.env.SNIPEIT_TOKEN         || cfg.snipeit_token         || null,
    clientId:     process.env.SNIPEIT_CLIENT_ID      || cfg.snipeit_client_id     || null,
    clientSecret: process.env.SNIPEIT_CLIENT_SECRET  || cfg.snipeit_client_secret || null,
    macFields,
  };
}

function buildClient(url, token) {
  const http = axios.create({
    baseURL: url.replace(/\/$/, '') + '/api/v1',
    headers: {
      Authorization:  `Bearer ${token}`,
      Accept:         'application/json',
      'Content-Type': 'application/json',
    },
    timeout: 30_000,
  });
  http.interceptors.request.use(async (config) => { await waitForSlot(); return config; });
  http.interceptors.response.use(undefined, async (err) => {
    const config = err.config;
    if (err.response?.status !== 429 || !config) throw err;
    config.__retry429 = (config.__retry429 || 0) + 1;
    if (config.__retry429 > MAX_429_RETRIES) throw err;
    const delay = retryDelayMs(config.__retry429, err.response.headers?.['retry-after']);
    console.warn(`[snipeit] 429 rate limited on ${config.method?.toUpperCase()} ${config.url}; retry ${config.__retry429} in ${Math.round(delay / 1000)}s`);
    await sleep(delay);
    return http(config);
  });
  return http;
}

// ---------------------------------------------------------------------------
// OAuth2 client_credentials token exchange — for Snipe-IT instances where
// the admin can only create an OAuth Client (client_id/secret) rather than
// generate a Personal Access Token from the account menu. Laravel Passport
// (what Snipe-IT's API runs on) supports this grant at the protocol level;
// the resulting access_token is cached in-process and refreshed shortly
// before it expires. Not persisted anywhere — a backend restart just means
// the next request re-fetches one, which is cheap and avoids storing a
// short-lived secret outside the settings table.
// ---------------------------------------------------------------------------
let cachedOAuthToken = null; // { accessToken, expiresAt }

async function fetchOAuthToken(url, clientId, clientSecret) {
  const res = await axios.post(`${url.replace(/\/$/, '')}/oauth/token`, {
    grant_type:    'client_credentials',
    client_id:     clientId,
    client_secret: clientSecret,
  }, {
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    timeout: 15_000,
  });
  const { access_token, expires_in } = res.data || {};
  if (!access_token) throw new Error('Snipe-IT OAuth token response had no access_token');
  return { accessToken: access_token, expiresAt: Date.now() + (expires_in ? expires_in * 1000 : 3600_000) };
}

async function getOAuthAccessToken(url, clientId, clientSecret) {
  // Refresh 60s before expiry rather than reacting to a 401, so a sync that
  // makes many requests doesn't get cut off mid-run by token expiry.
  if (cachedOAuthToken && cachedOAuthToken.expiresAt > Date.now() + 60_000) {
    return cachedOAuthToken.accessToken;
  }
  try {
    cachedOAuthToken = await fetchOAuthToken(url, clientId, clientSecret);
  } catch (err) {
    const detail = err.response ? `HTTP ${err.response.status} ${JSON.stringify(err.response.data)}` : err.message;
    throw new Error(`Snipe-IT OAuth token exchange failed: ${detail}`, { cause: err });
  }
  return cachedOAuthToken.accessToken;
}

async function getClient() {
  const cfg = await getConfig();
  if (!cfg.url) {
    throw new Error('Snipe-IT is not configured. Add SNIPEIT_URL in Settings → Integrations.');
  }

  if (cfg.clientId && cfg.clientSecret) {
    const accessToken = await getOAuthAccessToken(cfg.url, cfg.clientId, cfg.clientSecret);
    return buildClient(cfg.url, accessToken);
  }

  if (!cfg.token) {
    throw new Error(
      'Snipe-IT is not configured. Add either a Personal Access Token, or an OAuth Client ID + Secret, in Settings → Integrations.'
    );
  }
  // Snipe-IT Personal Access Tokens are long JWTs (Laravel Passport) —
  // typically 200+ characters with two dots. A short token is almost
  // certainly copied from the wrong place, so warn upfront rather than
  // let it fail with a bare "Unauthorized" from the server.
  if (cfg.token.length < 100 || cfg.token.split('.').length !== 3) {
    throw new Error(
      `Snipe-IT token looks too short/wrong-shaped to be a real Personal Access Token ` +
      `(those are long JWTs, 200+ characters). Generate one from your Snipe-IT account menu → ` +
      `"Manage API Keys" → "Create New Token", and copy the entire value — or use the OAuth ` +
      `Client ID + Secret fields instead if that's what your instance lets you create.`
    );
  }
  return buildClient(cfg.url, cfg.token);
}

// ---------------------------------------------------------------------------
// Paginate through hardware assets. Snipe-IT leaves Archived assets out of
// GET /hardware unless status=Archived is asked for -- see listAllAssets().
// ---------------------------------------------------------------------------
async function listAssets({ search, status } = {}) {
  const http   = await getClient();
  const assets = [];
  let offset   = 0;
  const limit  = 500;

  while (true) {
    const params = { limit, offset, sort: 'id', order: 'asc' };
    if (search) params.search = search;
    if (status) params.status = status;
    const res = await http.get('/hardware', { params });
    const rows = res.data?.rows || [];
    assets.push(...rows);
    if (assets.length >= (res.data?.total || 0) || !rows.length) break;
    offset += limit;
  }

  return assets;
}

// Every asset, live and archived. Archived ones are tagged _archived so
// syncAssets() can keep them apart (cross-sync treats them as present; RADIUS
// and IPAM ignore them).
async function listAllAssets() {
  const live     = await listAssets();
  const archived = await listAssets({ status: 'Archived' });
  const byId = new Map();
  for (const a of live) byId.set(a.id, { ...a, _archived: false });
  for (const a of archived) byId.set(a.id, { ...a, _archived: true });
  return [...byId.values()];
}

function isArchivedAsset(a) {
  return !!a._archived || String(a.status_label?.status_meta || '').toLowerCase() === 'archived';
}

async function getAsset(id) {
  const http = await getClient();
  const res  = await http.get(`/hardware/${id}`);
  return res.data;
}

// ---------------------------------------------------------------------------
// Discover custom field definitions from Snipe-IT.
// Tries GET /fields first (requires a token with sufficient scope); falls back
// to sampling a few assets and collecting their custom_fields keys, which
// works with any read-only token.
// ---------------------------------------------------------------------------
async function listCustomFields() {
  const http = await getClient();
  try {
    const res  = await http.get('/fields');
    const rows = res.data?.rows || [];
    return rows.map(f => ({
      key:    f.db_column_name,
      label:  f.name,
      format: f.format || null,
    })).filter(f => f.key);
  } catch {
    // /fields may 403 for limited-scope tokens — sample assets instead
    const sample = await listAssets();
    const seen   = new Map();
    for (const a of sample.slice(0, 30)) {
      for (const [k, v] of Object.entries(a.custom_fields || {})) {
        if (!seen.has(k)) seen.set(k, { key: k, label: v.field || k, format: v.field_format || null });
      }
    }
    return [...seen.values()];
  }
}

// ---------------------------------------------------------------------------
// Sync Snipe-IT assets into integration_devices
// ---------------------------------------------------------------------------
async function syncAssets() {
  const cfg    = await getConfig();
  const assets = await listAllAssets();
  let count = 0;

  for (const a of assets) {
    const serial   = a.serial || null;
    const model    = a.model?.name || null;
    const name     = a.name || null;
    const user     = a.assigned_to?.email || a.assigned_to?.name || null;
    const status   = a.status_label?.name || null;
    const osType   = a.category?.name || null;
    const assetTag = a.asset_tag || null;
    const archived = isArchivedAsset(a);
    const { _archived, ...raw } = a;

    // Build MAC list from admin-configured custom field keys.
    // Each field value may contain multiple MACs (comma/semicolon/newline-separated).
    // Falls back to a fuzzy label match if the admin hasn't configured any fields yet.
    let macs = [];
    if (cfg.macFields.length > 0) {
      for (const fieldKey of cfg.macFields) {
        const raw = a.custom_fields?.[fieldKey]?.value;
        if (raw) macs.push(...String(raw).split(/[,;\n]+/).map(s => s.trim()).filter(Boolean));
      }
    } else {
      const customMac = Object.values(a.custom_fields || {})
        .find(f => /mac/i.test(f.field || '') && f.value)?.value;
      if (customMac) macs.push(customMac);
    }
    if (a.mac_address) macs.unshift(a.mac_address);

    await pool.query(
      `INSERT INTO integration_devices
         (source, external_id, serial_number, mac_addresses, device_name, device_model,
          os_type, assigned_user, assigned_email, status, asset_tag, raw_data, snipe_archived, synced_at)
       VALUES ('snipeit',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW())
       ON CONFLICT (source, external_id) DO UPDATE SET
         serial_number = EXCLUDED.serial_number, mac_addresses = EXCLUDED.mac_addresses,
         device_name = EXCLUDED.device_name, device_model = EXCLUDED.device_model,
         os_type = EXCLUDED.os_type, assigned_user = EXCLUDED.assigned_user,
         assigned_email = EXCLUDED.assigned_email, status = EXCLUDED.status,
         asset_tag = EXCLUDED.asset_tag, raw_data = EXCLUDED.raw_data,
         snipe_archived = EXCLUDED.snipe_archived, synced_at = NOW()`,
      [String(a.id), serial, `{${macs.join(',')}}`, name, model, osType, user, user, status, assetTag, JSON.stringify(raw), archived]
    );
    count++;
  }

  await pool.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ('last_snipeit_sync',$1,NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [new Date().toISOString()]
  );

  return count;
}

// ---------------------------------------------------------------------------
// Create a new hardware asset in Snipe-IT
// ---------------------------------------------------------------------------
// asset_tag is left out on purpose: Snipe-IT then assigns the next
// auto-increment tag (needs "Generate auto-incrementing asset tags" on in
// Snipe-IT's settings, otherwise the create fails with a validation error).
// customFields: { <db column, e.g. _snipeit_google_aup_end_date_29>: value }.
function snipeError(res, fallback) {
  const m = res.data?.messages;
  const msg = typeof m === 'string' ? m : Object.values(m || {}).flat().join('; ');
  return new Error(msg || fallback);
}

async function createAsset({ name, serial, modelId, statusId = 1, customFields = {} }) {
  const http = await getClient();
  const res  = await http.post('/hardware', {
    name:      name || serial || 'Unnamed Device',
    serial:    serial || undefined,
    model_id:  modelId,
    status_id: statusId,
    ...customFields,
  });
  if (res.data?.status === 'error') throw snipeError(res, 'Snipe-IT create failed');
  return res.data?.payload || res.data;
}

// PATCH only the given fields (custom fields by DB column name).
async function updateAsset(id, fields) {
  const http = await getClient();
  const res  = await http.patch(`/hardware/${encodeURIComponent(id)}`, fields);
  if (res.data?.status === 'error') throw snipeError(res, 'Snipe-IT update failed');
  return res.data?.payload || res.data;
}

// ---------------------------------------------------------------------------
// List models (for cross-sync settings picker)
// ---------------------------------------------------------------------------
async function listModels({ search } = {}) {
  const http   = await getClient();
  const params = { limit: 100, sort: 'name', order: 'asc' };
  if (search) params.search = search;
  const res = await http.get('/models', { params });
  return (res.data?.rows || []).map(m => ({ id: m.id, name: m.name }));
}

// ---------------------------------------------------------------------------
// List status labels (for cross-sync settings picker)
// ---------------------------------------------------------------------------
async function listStatusLabels() {
  const http = await getClient();
  const res  = await http.get('/statuslabels', { params: { limit: 100 } });
  return (res.data?.rows || []).map(s => ({ id: s.id, name: s.name }));
}

module.exports = {
  getConfig, getClient, listAssets, listAllAssets, getAsset, syncAssets, listCustomFields,
  createAsset, updateAsset, listModels, listStatusLabels,
};
