/**
 * TLS certificate automation — ACME DNS-01 (Let's Encrypt).
 *
 * Why DNS-01 instead of HTTP-01: HTTP-01 requires Let's Encrypt to reach
 * port 80 on the requesting node directly, which means port-forwarding a
 * public IP per node. DNS-01 instead proves domain ownership via a TXT
 * record, so the ClassGuard server can stay on a private IP behind the VRRP
 * VIP — only the public DNS zone needs to be reachable.
 *
 * The issued cert/key live in Postgres (tls_config), the same shared store
 * every HA node already reads — so any node can write the cert to its local
 * volume without a separate file-sync mechanism.
 */

const acme   = require('acme-client');
const axios  = require('axios');
const fs     = require('fs');
const path   = require('path');
const {
  Route53Client,
  ChangeResourceRecordSetsCommand,
  ListHostedZonesByNameCommand,
} = require('@aws-sdk/client-route-53');
const { pool } = require('../db');
const { certNames, namesOf, parentOf } = require('./siteMove');

const CERT_DIR = process.env.TLS_CERT_DIR || '/app/certs';

// ---------------------------------------------------------------------------
// HTTP-01 challenge tokens — in-memory only. Issuance is one synchronous
// flow (order → serve token → Let's Encrypt fetches it → finalize), so there's
// no need to persist these across a restart; nginx proxies the well-known
// path straight to this process while a challenge is live.
// ---------------------------------------------------------------------------
const http01Tokens = new Map();

function getHttp01KeyAuth(token) {
  return http01Tokens.get(token) || null;
}

async function getConfig() {
  const { rows } = await pool.query('SELECT * FROM tls_config LIMIT 1');
  return rows[0] || {};
}

const SAVABLE_FIELDS = [
  'enabled', 'domain', 'acme_email', 'provider',
  'cloudflare_api_token', 'cloudflare_zone_id',
  'route53_access_key_id', 'route53_secret_access_key', 'route53_hosted_zone_id',
];

async function saveConfig(fields) {
  const entries = Object.entries(fields).filter(([k]) => SAVABLE_FIELDS.includes(k));
  if (!entries.length) return getConfig();
  const sets = entries.map(([k], i) => `${k} = $${i + 1}`).join(', ');
  const { rows } = await pool.query(
    `UPDATE tls_config SET ${sets}, updated_at = NOW() RETURNING *`,
    entries.map(([, v]) => v)
  );
  return rows[0];
}

async function persist(fields) {
  const keys = Object.keys(fields);
  const sets = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
  const { rows } = await pool.query(
    `UPDATE tls_config SET ${sets}, updated_at = NOW() RETURNING *`,
    keys.map(k => fields[k])
  );
  return rows[0];
}

function writeCertToDisk(certPem, keyPem) {
  fs.mkdirSync(CERT_DIR, { recursive: true });
  fs.writeFileSync(path.join(CERT_DIR, 'fullchain.pem'), certPem, { mode: 0o644 });
  fs.writeFileSync(path.join(CERT_DIR, 'privkey.pem'), keyPem, { mode: 0o600 });
  // Marker only this function ever writes — the frontend's self-signed
  // placeholder (docker-entrypoint-tls.sh) is generated independently and
  // never reaches this code path, so this file's mere existence means a
  // real Let's Encrypt cert is on disk. nginx checks for it per-request
  // (`if (-f ...)`, no reload needed) to decide whether to redirect plain
  // HTTP to HTTPS — can't redirect before a real cert exists, or admins
  // reaching the server for the first time over HTTP would hit an SSL
  // error instead of the self-signed-but-working placeholder.
  fs.writeFileSync(path.join(CERT_DIR, '.le-active'), '');
}

// ---------------------------------------------------------------------------
// Cloudflare DNS-01 record management
// ---------------------------------------------------------------------------
// The zone ID in the settings is for the domain that was there when it was entered.
// During a change of address the other name can be in another zone.
const sameZone = (cfg, name) => !cfg.move_from || parentOf(name) === parentOf(cfg.move_from);

async function cloudflareFindZoneId(cfg, domain) {
  if (cfg.cloudflare_zone_id && sameZone(cfg, domain)) return cfg.cloudflare_zone_id;
  const labels = domain.split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const candidate = labels.slice(i).join('.');
    const { data } = await axios.get('https://api.cloudflare.com/client/v4/zones', {
      params:  { name: candidate },
      headers: { Authorization: `Bearer ${cfg.cloudflare_api_token}` },
    });
    if (data.result?.length) return data.result[0].id;
  }
  if (cfg.cloudflare_zone_id) return cfg.cloudflare_zone_id;
  throw new Error(`Could not find a Cloudflare zone for ${domain}`);
}

async function cloudflareCreateTxt(cfg, domain, recordName, recordValue) {
  const zoneId = await cloudflareFindZoneId(cfg, domain);
  const { data } = await axios.post(
    `https://api.cloudflare.com/client/v4/zones/${zoneId}/dns_records`,
    { type: 'TXT', name: recordName, content: recordValue, ttl: 60 },
    { headers: { Authorization: `Bearer ${cfg.cloudflare_api_token}`, 'Content-Type': 'application/json' } }
  );
  return { zoneId, recordId: data.result.id };
}

async function cloudflareDeleteTxt(cfg, zoneId, recordId) {
  await axios.delete(`https://api.cloudflare.com/client/v4/zones/${zoneId}/dns_records/${recordId}`, {
    headers: { Authorization: `Bearer ${cfg.cloudflare_api_token}` },
  }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Route53 DNS-01 record management
// ---------------------------------------------------------------------------
function route53Client(cfg) {
  return new Route53Client({
    region: 'us-east-1',
    credentials: {
      accessKeyId:     cfg.route53_access_key_id,
      secretAccessKey: cfg.route53_secret_access_key,
    },
  });
}

async function route53FindZoneId(cfg, domain) {
  if (cfg.route53_hosted_zone_id && sameZone(cfg, domain)) return cfg.route53_hosted_zone_id;
  const client = route53Client(cfg);
  const labels = domain.split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const candidate = labels.slice(i).join('.') + '.';
    const res = await client.send(new ListHostedZonesByNameCommand({ DNSName: candidate, MaxItems: '1' }));
    if (res.HostedZones?.[0]?.Name === candidate) return res.HostedZones[0].Id;
  }
  if (cfg.route53_hosted_zone_id) return cfg.route53_hosted_zone_id;
  throw new Error(`Could not find a Route53 hosted zone for ${domain}`);
}

async function route53UpsertTxt(cfg, zoneId, recordName, recordValue) {
  const client = route53Client(cfg);
  await client.send(new ChangeResourceRecordSetsCommand({
    HostedZoneId: zoneId,
    ChangeBatch: {
      Changes: [{
        Action: 'UPSERT',
        ResourceRecordSet: {
          Name: recordName, Type: 'TXT', TTL: 60,
          ResourceRecords: [{ Value: `"${recordValue}"` }],
        },
      }],
    },
  }));
}

async function route53DeleteTxt(cfg, zoneId, recordName, recordValue) {
  const client = route53Client(cfg);
  await client.send(new ChangeResourceRecordSetsCommand({
    HostedZoneId: zoneId,
    ChangeBatch: {
      Changes: [{
        Action: 'DELETE',
        ResourceRecordSet: {
          Name: recordName, Type: 'TXT', TTL: 60,
          ResourceRecords: [{ Value: `"${recordValue}"` }],
        },
      }],
    },
  })).catch(() => {});
}

// ---------------------------------------------------------------------------
// ACME client bootstrap (shared account key, persisted in tls_config)
// ---------------------------------------------------------------------------
async function getClient(cfg, options = {}) {
  let accountKey = cfg.account_key_pem;
  if (!accountKey) {
    accountKey = (await acme.crypto.createPrivateKey()).toString();
    await persist({ account_key_pem: accountKey });
  }
  const client = new acme.Client({
    directoryUrl: process.env.ACME_DIRECTORY_URL || acme.directory.letsencrypt.production,
    accountKey,
    ...options,
  });
  // Each new acme.Client instance starts with no known account URL, even when
  // reusing a key that's already registered — createAccount() binds it. This
  // is safe to call every time: Let's Encrypt treats a key that's already
  // registered as "already exists" and just returns the existing account
  // instead of erroring, which is exactly what acme-client expects here.
  await client.createAccount({
    termsOfServiceAgreed: true,
    ...(cfg.acme_email ? { contact: [`mailto:${cfg.acme_email}`] } : {}),
  });
  return client;
}

async function finishIssuance(certPem, keyPem) {
  const info = acme.crypto.readCertificateInfo(certPem);
  writeCertToDisk(certPem, keyPem);
  return persist({
    cert_pem:         certPem.toString(),
    privkey_pem:      keyPem.toString(),
    cert_issued_at:   new Date(),
    cert_expires_at:  info.notAfter,
    last_error:       null,
    last_attempt_at:  new Date(),
    manual_challenge: null,
  });
}

// ---------------------------------------------------------------------------
// Automatic providers (Cloudflare / Route53) — single round-trip issuance
// ---------------------------------------------------------------------------
async function issueAutomatic() {
  const cfg = await getConfig();
  if (!cfg.domain) throw new Error('Set a domain before issuing a certificate');

  const client = await getClient(cfg);
  const names = certNames(cfg);
  const [certKey, csr] = await acme.crypto.createCsr({ commonName: names[0], altNames: names });

  const pending = new Map(); // record value → where it was made

  try {
    const certPem = await client.auto({
      csr,
      email: cfg.acme_email || undefined,
      termsOfServiceAgreed: true,
      challengePriority: cfg.provider === 'http01' ? ['http-01'] : ['dns-01'],
      challengeCreateFn: async (authz, challenge) => {
        if (cfg.provider === 'http01') {
          const keyAuth = await client.getChallengeKeyAuthorization(challenge);
          http01Tokens.set(challenge.token, keyAuth);
          return;
        }
        const name        = authz.identifier.value;
        const recordName  = `_acme-challenge.${name}`;
        const recordValue = await client.getChallengeKeyAuthorization(challenge);
        if (cfg.provider === 'cloudflare') {
          pending.set(recordValue, await cloudflareCreateTxt(cfg, name, recordName, recordValue));
        } else if (cfg.provider === 'route53') {
          const zoneId = await route53FindZoneId(cfg, name);
          await route53UpsertTxt(cfg, zoneId, recordName, recordValue);
          pending.set(recordValue, { zoneId, recordName });
        } else {
          throw new Error(`issueAutomatic() does not support provider "${cfg.provider}"`);
        }
      },
      challengeRemoveFn: async (authz, challenge) => {
        if (cfg.provider === 'http01') {
          http01Tokens.delete(challenge.token);
          return;
        }
        const recordValue = await client.getChallengeKeyAuthorization(challenge);
        const made = pending.get(recordValue);
        if (!made) return;
        if (cfg.provider === 'cloudflare') {
          await cloudflareDeleteTxt(cfg, made.zoneId, made.recordId);
        } else if (cfg.provider === 'route53') {
          await route53DeleteTxt(cfg, made.zoneId, made.recordName, recordValue);
        }
      },
    });

    return await finishIssuance(certPem, certKey);
  } catch (err) {
    await persist({ last_error: err.message, last_attempt_at: new Date() });
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Manual provider — two-phase flow since a human has to add the DNS record
// between "start" and "confirm"
// ---------------------------------------------------------------------------
async function startManualChallenge() {
  const cfg = await getConfig();
  if (!cfg.domain) throw new Error('Set a domain before issuing a certificate');

  const client = await getClient(cfg);
  const names = certNames(cfg);
  const [certKey, csr] = await acme.crypto.createCsr({ commonName: names[0], altNames: names });

  const order = await client.createOrder({ identifiers: names.map(value => ({ type: 'dns', value })) });
  const records = [];
  for (const authz of await client.getAuthorizations(order)) {
    if (authz.status === 'valid') continue; // checked for an earlier certificate, lately
    const challenge = authz.challenges.find(c => c.type === 'dns-01');
    if (!challenge) throw new Error('Let\'s Encrypt did not offer a dns-01 challenge for this domain');
    records.push({
      authz, challenge,
      recordName:  `_acme-challenge.${authz.identifier.value}`,
      recordValue: await client.getChallengeKeyAuthorization(challenge),
    });
  }

  await persist({
    manual_challenge: { order, records, certKey: certKey.toString('base64'), csr: csr.toString('base64') },
    last_attempt_at: new Date(),
    last_error: null,
  });

  // None are needed when Let's Encrypt still knows every name.
  return { records: records.map(({ recordName, recordValue }) => ({ recordName, recordValue })) };
}

async function completeManualChallenge() {
  const cfg = await getConfig();
  const pending = cfg.manual_challenge;
  if (!pending) throw new Error('No pending challenge — click "Start" first');

  const client    = await getClient(cfg);
  const certKey   = Buffer.from(pending.certKey, 'base64');
  const csr       = Buffer.from(pending.csr, 'base64');

  try {
    // One that was started before 0.94.0 has a single record.
    const records = pending.records || [pending];
    // All of them first: Let's Encrypt gives up on a name whose record is missing.
    // A short look, because someone is waiting and can press the button again.
    const looker = await getClient(cfg, { backoffAttempts: 2, backoffMin: 3000, backoffMax: 3000 });
    const missing = (await Promise.all(records.map(({ authz, challenge, recordName }) =>
      looker.verifyChallenge(authz, challenge).then(() => null, () => recordName || `_acme-challenge.${authz.identifier.value}`)))).filter(Boolean);
    if (missing.length) throw new Error(`The TXT record isn't there yet, or has another value: ${missing.join(', ')}. New records can take a few minutes.`);
    for (const { challenge } of records) {
      await client.completeChallenge(challenge);
      await client.waitForValidStatus(challenge);
    }

    const finalized = await client.finalizeOrder(pending.order, csr);
    const certPem   = await client.getCertificate(finalized);

    return await finishIssuance(certPem, certKey);
  } catch (err) {
    await persist({ last_error: err.message, last_attempt_at: new Date() });
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Write the DB cert to disk if it differs from what's there, and the domain name
// for nginx. Runs on every server at the start and every minute, so each one
// has a new or renewed cert without being the one that issued it.
// ---------------------------------------------------------------------------
const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i;

// Without it, nginx takes a visit to this domain for a blocked site. nginx reads
// this file as configuration, so only a real domain name gets in.
function writeServerName(...domains) {
  const file = path.join(CERT_DIR, 'server-name.conf');
  const names = domains.filter(d => DOMAIN.test(d || '')).map(d => d.toLowerCase());
  const wanted = names.length ? `server_name ${names.join(' ')};\n` : '';
  let now = '';
  try { now = fs.readFileSync(file, 'utf8'); } catch { /* not there yet */ }
  if (now === wanted) return;
  fs.mkdirSync(CERT_DIR, { recursive: true });
  fs.writeFileSync(`${file}.new`, wanted);
  fs.renameSync(`${file}.new`, file);
}

async function syncCertFromDb() {
  try {
    const cfg = await getConfig();
    writeServerName(...namesOf(cfg));
    if (!cfg.cert_pem || !cfg.privkey_pem) return;

    const onDiskPath = path.join(CERT_DIR, 'fullchain.pem');
    let onDisk = '';
    try { onDisk = fs.readFileSync(onDiskPath, 'utf8'); } catch (_) {}

    // Only overwrite if the DB cert differs — avoids unnecessary nginx reloads.
    if (onDisk.trim() !== cfg.cert_pem.trim()) {
      writeCertToDisk(cfg.cert_pem, cfg.privkey_pem);
      console.log('[acmeTls] synced cert from DB to disk');
    }
  } catch (err) {
    console.warn('[acmeTls] cert sync failed:', err.message);
  }
}

// ---------------------------------------------------------------------------
// Renewal check — call from a daily cron. Auto-renews everything except
// "manual" (DNS-01 with no provider API) since that needs an admin to repeat
// the DNS step by hand — we just flag it instead.
// ---------------------------------------------------------------------------
async function renewIfNeeded() {
  const cfg = await getConfig();

  // Backfill the .le-active marker (see writeCertToDisk) for certs that
  // were already issued before that marker existed, or if it was somehow
  // lost — reflects "a real cert is on disk right now" regardless of
  // whether auto-renewal happens to be enabled at this exact moment, since
  // disabling renewal doesn't retroactively invalidate an already-issued
  // cert still sitting there. Runs on this same daily cron tick, cheap
  // fs check, self-heals without waiting for the next actual renewal
  // (which could be months away).
  const markerPath = path.join(CERT_DIR, '.le-active');
  if (cfg.cert_pem) {
    fs.mkdirSync(CERT_DIR, { recursive: true });
    try { fs.writeFileSync(markerPath, '', { flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }

  if (!cfg.enabled || !cfg.cert_expires_at) return { renewed: false };

  const daysLeft = (new Date(cfg.cert_expires_at) - Date.now()) / 86_400_000;
  if (daysLeft > 30) return { renewed: false, daysLeft };

  if (cfg.provider === 'manual') {
    await persist({ last_error: `Certificate expires in ${Math.round(daysLeft)} days — manual DNS-01 renewal required (Settings → TLS).` });
    return { renewed: false, daysLeft, needsManualAction: true };
  }

  await issueAutomatic();
  return { renewed: true };
}

module.exports = {
  getConfig, saveConfig,
  issueAutomatic, startManualChallenge, completeManualChallenge,
  renewIfNeeded, syncCertFromDb, writeServerName, CERT_DIR, getHttp01KeyAuth,
};
