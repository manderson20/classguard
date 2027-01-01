// Reads the bookmarks set for managed Chrome in Google Admin. Only reads: what
// a policy does with them is decided elsewhere.
const { google } = require('googleapis');
const { pool } = require('../db');
const { getServiceAccountAuth } = require('./google');
const { classifyUrl } = require('./goguardianImport');

const OU_SCOPE     = 'https://www.googleapis.com/auth/admin.directory.orgunit.readonly';
const POLICY_SCOPE = 'https://www.googleapis.com/auth/chrome.management.policy.readonly';
const POLICY       = 'chrome.users.ManagedBookmarksSetting';
const AT_ONCE      = 5;
// Reading is a POST, which gaxios doesn't retry unless told to.
const RETRY = { retryConfig: { retry: 5, retryDelay: 500, httpMethodsToRetry: ['GET', 'POST'], statusCodesToRetry: [[429, 429], [500, 599]] } };

async function getSetting(key) {
  const { rows } = await pool.query('SELECT value FROM settings WHERE key = $1', [key]);
  return rows[0]?.value || null;
}

// The website a bookmark's address is on, or null for an IP address or anything else a
// domain rule can't hold.
function siteOf(address) {
  try {
    const url = new URL(address);
    if (!/^https?:$/.test(url.protocol)) return null;
    const found = classifyUrl(url.hostname.replace(/^www\./, ''));
    return found.kind === 'domain' ? found.value : null;
  } catch {
    return null;
  }
}

// Google nests them as { link: { name, url } } and { folder: { name, entries } }.
function linksIn(entries) {
  return (Array.isArray(entries) ? entries : []).flatMap(({ link, folder } = {}) => [
    ...(link?.url ? [link.url] : []),
    ...linksIn(folder?.entries),
  ]);
}

// What Google's refusal means, with `setup` for the page: the steps that are
// missing in Google, or nothing when it's something else.
async function explain(err, scope) {
  const data   = err.response?.data;
  const code   = typeof data?.error === 'string' ? data.error : null;
  const status = err.response?.status;
  const text   = data?.error?.message || data?.error_description || err.message;
  const reasons = [...(data?.error?.details || []), ...(data?.error?.errors || [])].map(d => d.reason);

  let key = {};
  try { key = JSON.parse(await getSetting('google_service_account_json')) || {}; } catch { /* a key file, or none */ }
  const api = scope === POLICY_SCOPE ? { name: 'Chrome Policy API', id: 'chromepolicy.googleapis.com' } : { name: 'Admin SDK API', id: 'admin.googleapis.com' };
  const enable = {
    name: api.name,
    url: `https://console.cloud.google.com/apis/library/${api.id}${key.project_id ? `?project=${encodeURIComponent(key.project_id)}` : ''}`,
  };
  const fail = (message, setup) => Object.assign(new Error(message), setup && { setup });

  if (['unauthorized_client', 'access_denied', 'invalid_scope'].includes(code) || reasons.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT')) {
    return fail('Google Admin has not given ClassGuard permission to read this yet.', { scope, clientId: key.client_id || null, api: enable });
  }
  if (reasons.includes('SERVICE_DISABLED') || reasons.includes('accessNotConfigured')) {
    return fail(`The ${api.name} is not turned on in Google Cloud.`, { api: enable });
  }
  if (code === 'invalid_grant') {
    return fail(`Google did not accept the Super Admin Email or the saved key. Check both under Integrations > Google Workspace > Service Account. Google said: ${text}`);
  }
  if (status === 403) {
    return fail(`Google refused. The Super Admin Email under Integrations > Google Workspace > Service Account must be a super admin in Google. Google said: ${text}`);
  }
  return fail(text);
}

async function ask(scope, run) {
  const auth = await getServiceAccountAuth([scope]);
  try {
    return await run(auth);
  } catch (err) {
    throw await explain(err, scope);
  }
}

// [{ ou, sites: [{ domain, urls }] }], for the organizational units that have
// their own bookmarks. A unit that isn't listed has those of the nearest listed
// one above it. No sites means the bookmarks were cleared there.
async function findManagedBookmarks() {
  const customer = await getSetting('google_customer_id') || process.env.GOOGLE_CUSTOMER_ID || 'my_customer';

  const units = await ask(OU_SCOPE, async auth => {
    const { data } = await google.admin({ version: 'directory_v1', auth })
      .orgunits.list({ customerId: customer, type: 'allIncludingParent' }, RETRY);
    return (data.organizationUnits || []).map(u => ({ id: `orgunits/${u.orgUnitId.replace(/^id:/, '')}`, ou: u.orgUnitPath }));
  });

  const found = [];
  await ask(POLICY_SCOPE, async auth => {
    const { policies } = google.chromepolicy({ version: 'v1', auth }).customers;
    const waiting = [...units];
    const next = async () => {
      for (let unit = waiting.shift(); unit; unit = waiting.shift()) {
        const { data } = await policies.resolve({
          customer: `customers/${customer}`,
          requestBody: { policySchemaFilter: POLICY, policyTargetKey: { targetResource: unit.id } },
        }, RETRY);
        // A unit also answers with what it inherits. The source says where it was set.
        const own = (data.resolvedPolicies || []).find(p => p.sourceKey?.targetResource === unit.id);
        if (!own) continue;
        const sites = new Map();
        for (const url of linksIn(own.value?.value?.managedBookmarks?.bookmarks)) {
          const domain = siteOf(url);
          if (domain) sites.set(domain, [...new Set([...(sites.get(domain) || []), url])]);
        }
        found.push({
          ou: unit.ou,
          sites: [...sites].map(([domain, urls]) => ({ domain, urls })).sort((a, b) => a.domain.localeCompare(b.domain)),
        });
      }
    };
    // One failure empties the queue, so the others stop too.
    await Promise.all(Array.from({ length: AT_ONCE }, () => next().catch(err => { waiting.length = 0; throw err; })));
  });
  return found.sort((a, b) => a.ou.localeCompare(b.ou));
}

module.exports = { findManagedBookmarks };
