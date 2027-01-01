// Who may sign in with Google, for the website and the Chrome extension.
const config = require('../config');
const { pool } = require('../db');

async function getGoogleConfig() {
  const { rows } = await pool.query(
    `SELECT key, value FROM settings
     WHERE key IN ('google_client_id','google_client_secret','google_redirect_uri','google_workspace_domain','extension_oauth_client_id')`
  );
  const db = Object.fromEntries(rows.map(r => [r.key, r.value]));

  return {
    clientId:          config.google.clientId        || db.google_client_id        || null,
    clientSecret:      config.google.clientSecret    || db.google_client_secret    || null,
    redirectUri:       config.google.redirectUri     || db.google_redirect_uri     || null,
    workspaceDomain:   config.google.workspaceDomain || db.google_workspace_domain || null,
    extensionClientId: db.extension_oauth_client_id  || null,
  };
}

const domainOf = (email) => String(email || '').toLowerCase().split('@')[1] || '';

// workspaceDomain may be a comma-separated list: one Workspace account often
// has several domains (staff on example.org, students on students.example.org),
// and Google's hd claim is the one the person belongs to.
const listed = (value) => (value || '').split(',').map(d => d.trim().toLowerCase()).filter(Boolean);

const WRONG_DOMAIN = 'Account domain not authorized for this ClassGuard instance';

// Domains of the people the Google sync brought in, so the school's own.
async function isSyncedDomain(domain) {
  const { rows: [r] } = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM users WHERE google_ou IS NOT NULL AND split_part(lower(email), '@', 2) = $1) AS yes`, [domain]);
  return r.yes;
}

/**
 * Why this Google account may not sign in, or null if it may.
 * extension: students too. The domain in Settings was only ever checked for the
 * website, so it may list just the staff's. Then a synced domain counts as well.
 * While no domain is set, so does having an account already.
 */
async function refusal(profile, workspaceDomain, { extension = false } = {}) {
  const { sub, email, email_verified: verified, hd } = profile;
  if (!sub || !email || verified === false || verified === 'false') return 'Google has not verified this account';

  const domains = listed(workspaceDomain);
  if (domains.includes(String(hd || '').toLowerCase())) return null;
  // hd is only there for accounts a school or company manages.
  if (hd && (extension || !domains.length) && await isSyncedDomain(domainOf(email))) return null;
  if (domains.length) return WRONG_DOMAIN;

  const { rows: [known] } = await pool.query(
    'SELECT EXISTS (SELECT 1 FROM users WHERE google_id = $1 OR lower(email) = lower($2)) AS yes', [sub, email]);
  return known.yes ? null : `${WRONG_DOMAIN}. Set the school's domain under Integrations > Google Workspace > Google Sign-In.`;
}

// Client IDs start with the number of the Google Cloud project they're in.
const projectOf = (clientId) => /^(\d+)-/.exec(clientId || '')?.[1] || null;

/**
 * Was this access token made for ClassGuard? Any app someone signs in to with
 * Google holds a token that says who they are, and it must not work here.
 * The client IDs in Settings count, and others in the same Google Cloud project,
 * so a changed client ID doesn't stop extensions that are already installed.
 */
function isOurClient(clientId, { clientId: web, extensionClientId: extension }) {
  const ours = [web, extension].filter(Boolean).map(s => s.trim());
  return ours.includes(clientId) || (!!projectOf(clientId) && ours.some(id => projectOf(id) === projectOf(clientId)));
}

/** Google's answer to who an access token belongs to, and which app it was made for. */
async function readAccessToken(accessToken) {
  const ask = async (url, method) => {
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${accessToken}`, ...(method === 'POST' && { 'Content-Type': 'application/x-www-form-urlencoded' }) },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error('Google refused the token');
    return res.json();
  };
  const [token, profile] = await Promise.all([
    ask('https://oauth2.googleapis.com/tokeninfo', 'POST'),
    ask('https://www.googleapis.com/oauth2/v3/userinfo', 'GET'),
  ]);
  return { profile, clientIds: [token.aud, token.azp].filter(Boolean) };
}

module.exports = { getGoogleConfig, refusal, isOurClient, readAccessToken };
