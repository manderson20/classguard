// Moving ClassHawk to another address, such as from classguard.example.org to
// classhawk.example.org, without cutting anyone off:
//
//   1. start()    the web server answers to both names, on every server (acmeTls.js)
//   2. checkDns() and a certificate for both names
//   3. switchTo() the new one is given out: links, emails, installers. Chrome moves
//                 over with its next heartbeat (chrome-extension/src/lib/api.js)
//   4. saw()      remembers which address each device uses
//   5. finish()   the old name goes. Until then goBack() undoes the switch
//
// The state is in tls_config, so every server and every backup has it.
const crypto = require('crypto');
const dns    = require('dns').promises;
const https  = require('https');
const acme   = require('acme-client');
const { query, withTransaction } = require('../db');

const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

const parentOf = (name) => name.split('.').slice(1).join('.');

class MoveError extends Error {}

const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase(); } catch { return null; } };

// What someone typed, which may be a whole web address.
function cleanDomain(text) {
  const typed = String(text || '').trim().toLowerCase();
  const host = (typed.includes('://') ? hostOf(typed) : typed.split('/')[0])?.replace(/\.$/, '') || '';
  return DOMAIN.test(host) ? host : null;
}

const READ = 'SELECT enabled, domain, provider, cert_pem, cert_expires_at, last_error, manual_challenge, move_from, move_to, move_started_at, move_switched_at, move_done, last_move FROM tls_config LIMIT 1';
const read = async (db = { query }) => (await db.query(READ)).rows[0] || {};

// Every request asks, so it is kept for a moment. Changes here forget it at once.
let kept = null;
async function current() {
  if (!kept || Date.now() - kept.at > 20_000) kept = { at: Date.now(), row: await read() };
  return kept.row;
}
const forget = () => { kept = null; };

/** Every name this ClassHawk answers to now, the one that is given out first. */
const namesOf = (row) => [...new Set([row.domain, row.move_from, row.move_to].filter(Boolean).map(n => n.toLowerCase()))];
// The certificate's first name stays the old one until the move ends, for Wi-Fi
// devices that compare it with the name in their profile.
const certNames = (row) => [...new Set([row.move_from, ...namesOf(row)].filter(Boolean))];

const names = async () => namesOf(await current());

/** What Chrome is told during a move: the address to use, then the other one. */
async function forDevices() {
  const row = await current();
  return row.move_to ? namesOf(row).map(n => `https://${n}`) : undefined;
}

function certificateNames(pem) {
  if (!pem) return [];
  try {
    const { domains } = acme.crypto.readCertificateInfo(pem);
    return [...new Set([domains.commonName, ...domains.altNames].filter(Boolean).map(n => n.toLowerCase()))];
  } catch { return []; }
}

function moving(row) {
  if (!row.move_to) throw new MoveError('No change of address is under way');
  return row;
}

async function start(text) {
  const to = cleanDomain(text);
  if (!to) throw new MoveError('Enter a full name, such as classhawk.example.org');
  const row = await read();
  if (row.move_to) throw new MoveError('A change of address is already under way');
  if (!row.enabled || !row.domain || !row.cert_pem) throw new MoveError('Set up the certificate of your current address first');
  if (to === row.domain.toLowerCase()) throw new MoveError('That is already your address');
  await withTransaction(async (db) => {
    await db.query(`UPDATE tls_config SET move_from = lower(domain), move_to = $1, move_started_at = NOW(), move_switched_at = NULL, move_done = '{}',
                      manual_challenge = NULL, last_error = NULL, updated_at = NOW()`, [to]);
    await db.query('DELETE FROM address_uses');
  });
  await changed();
}

// Nginx on this server learns about it now, the other servers within a minute.
async function changed() {
  forget();
  lastWritten.clear();
  await require('./acmeTls').syncCertFromDb();
}

// --- Checks ---

// Inside uses this server's own DNS. Outside asks public DNS servers.
const outside = new dns.Resolver({ timeout: 3000, tries: 2 });
outside.setServers(['1.1.1.1', '8.8.8.8']);
const lookUp = async (resolver, name) => {
  const found = await Promise.all([resolver.resolve4(name), resolver.resolve6(name)].map(p => p.catch(err => err)));
  const addresses = found.flatMap(f => (Array.isArray(f) ? f : [])).sort();
  // A name that doesn't exist is an answer. No answer isn't.
  const answered = addresses.length || found.some(f => ['ENOTFOUND', 'ENODATA'].includes(f?.code));
  return answered ? addresses : null;
};

// Does the new name lead to where the old one does? [{ where, old, new, ok }]
function compareDns(views) {
  const known = views.filter(v => v.old && v.new);
  const rows = known.map(v => ({ ...v, ok: v.new.length > 0 && (!v.old.length || v.new.join() === v.old.join()) }));
  // A server that only works inside the school isn't in public DNS, and needn't be.
  const needed = rows.filter(v => v.old.length);
  return { views: rows, ok: needed.length ? needed.every(v => v.ok) : rows.some(v => v.ok) };
}

async function checkDns({ inside = dns, publicDns = outside } = {}) {
  const row = moving(await read());
  const views = await Promise.all([['inside', inside], ['outside', publicDns]].map(async ([where, resolver]) => {
    const [old, next] = await Promise.all([row.move_from, row.move_to].map(n => lookUp(resolver, n)));
    return { where, old, new: next };
  }));
  return { ...compareDns(views), own: await ownRecord(row) };
}

// Calls this ClassHawk by its new name, the way a device would: name, certificate
// and web server. Only the server that asked knows the token.
const tokens = new Set();
const isToken = (token) => tokens.has(token);
function reach(name, { lookup, ca, port } = {}) {
  const token = crypto.randomBytes(16).toString('hex');
  tokens.add(token);
  return new Promise((resolve) => {
    const req = https.get({ host: name, port, path: `/api/v1/site-address/hello/${token}`, timeout: 8000, agent: false, lookup, ca }, (res) => {
      res.resume();
      resolve(res.statusCode === 200 ? { ok: true } : { ok: false, error: 'Another server answered at this name.' });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', err => resolve({ ok: false, error: WHY[err.code] || `No secure connection: ${err.message}` }));
  }).finally(() => tokens.delete(token));
}
const WHY = {
  ENOTFOUND: 'This name has no DNS record yet.', ETIMEDOUT: 'No answer at this name.', ECONNREFUSED: 'No answer at this name.', EHOSTUNREACH: 'No answer at this name.',
  ERR_TLS_CERT_ALTNAME_INVALID: 'The certificate there is for another name. A new certificate can take a minute to arrive.',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'No trusted certificate there yet. A new certificate can take a minute to arrive.',
};

// --- The same DNS record in ClassHawk's own DNS ---

async function ownRecord(row) {
  const { getFqdn } = require('./localDnsCache');
  const { rows } = await query(
    `SELECT r.name, r.type, r.value, r.ttl, z.id AS zone_id, z.name AS zone FROM dns_zone_records r JOIN dns_zones z ON z.id = r.zone_id
     WHERE r.is_active AND z.is_active AND r.type IN ('A', 'AAAA', 'CNAME')`);
  const at = (name) => rows.filter(r => getFqdn(r.zone, r.name) === name);
  const old = at(row.move_from);
  if (!old.length) return null;
  const { rows: zones } = await query("SELECT id, name FROM dns_zones WHERE is_active AND type = 'forward'");
  const zone = zones.filter(z => row.move_to === z.name.toLowerCase() || row.move_to.endsWith(`.${z.name.toLowerCase()}`))
    .sort((a, b) => b.name.length - a.name.length)[0];
  return { exists: at(row.move_to).length > 0, zone: zone?.name || null, zone_id: zone?.id, records: old };
}

async function addOwnRecord() {
  const row = moving(await read());
  const own = await ownRecord(row);
  if (!own) throw new MoveError("ClassHawk's own DNS has no record for the current address");
  if (own.exists) return;
  if (!own.zone) throw new MoveError('Add a zone for the new name under DNS Records first');
  const zone = own.zone.toLowerCase();
  const name = row.move_to === zone ? '@' : row.move_to.slice(0, -zone.length - 1);
  for (const r of own.records) {
    await query('INSERT INTO dns_zone_records (zone_id, name, type, value, ttl) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING', [own.zone_id, name, r.type, r.value, r.ttl]);
  }
  await require('./localDnsCache').rebuildCache();
}

// --- Switching ---

// Settings in which someone typed the address themselves.
async function rewrite(db, from, to) {
  const swap = (url) => (hostOf(url) === from ? url.replace(/^(https?:\/\/)[^/:?#]+/i, `$1${to}`) : null);
  const { rows } = await db.query("SELECT key, value FROM settings WHERE key IN ('extension_public_url', 'google_redirect_uri')");
  for (const { key, value } of rows) {
    const next = swap(value || '');
    if (next) await db.query('UPDATE settings SET value = $2 WHERE key = $1', [key, next]);
  }
  const { rows: [mac] } = await db.query('SELECT server_url FROM mac_app_config');
  const next = swap(mac?.server_url || '');
  if (next) await db.query('UPDATE mac_app_config SET server_url = $1', [next]);
}

async function giveOut(which) {
  await withTransaction(async (db) => {
    const { rows: [row] } = await db.query('SELECT domain, cert_pem, move_from, move_to FROM tls_config LIMIT 1 FOR UPDATE');
    moving(row);
    const to = row[which];
    const from = which === 'move_to' ? row.move_from : row.move_to;
    if (!certificateNames(row.cert_pem).includes(to)) throw new MoveError('Get a certificate for both addresses first');
    await rewrite(db, from, to);
    await db.query(`UPDATE tls_config SET domain = $1, move_switched_at = ${which === 'move_to' ? 'COALESCE(move_switched_at, NOW())' : 'NULL'}, updated_at = NOW()`, [to]);
  });
  await changed();
  // Students' policies hold the address of a live WingBeat session.
  await require('./policyResolver').invalidateAllPolicies().catch(err => console.error('[site-move] policies:', err.message));
}

async function switchTo({ anyway = false } = {}) {
  const row = moving(await read());
  if (!certificateNames(row.cert_pem).includes(row.move_to)) throw new MoveError('Get a certificate for both addresses first');
  const { ok, error } = anyway ? { ok: true } : await reach(row.move_to);
  if (!ok) throw new MoveError(`${row.move_to} can't be reached yet. ${error}`);
  await giveOut('move_to');
}

const goBack = () => giveOut('move_from');

async function cancel() {
  const row = moving(await read());
  if (row.move_switched_at) throw new MoveError('Go back to the old address first');
  await end(null);
}

async function finish() {
  const row = moving(await read());
  if (!row.move_switched_at) throw new MoveError('Switch to the new address first');
  await end({ from: row.move_from, to: row.move_to, started_at: row.move_started_at, finished_at: new Date() });
}

// The certificate still has both names, which does no harm. Where nobody has to do
// anything for a new one, it is replaced right away.
async function end(last) {
  // The DNS provider's zone in the settings was the old domain's.
  const otherZone = !!last && parentOf(last.from) !== parentOf(last.to);
  const { rows: [row] } = await query(
    `UPDATE tls_config SET move_from = NULL, move_to = NULL, move_started_at = NULL, move_switched_at = NULL, move_done = '{}', manual_challenge = NULL,
       cloudflare_zone_id = CASE WHEN $2 THEN NULL ELSE cloudflare_zone_id END, route53_hosted_zone_id = CASE WHEN $2 THEN NULL ELSE route53_hosted_zone_id END,
       last_move = COALESCE($1, last_move), updated_at = NOW() RETURNING provider, cert_pem`, [last && JSON.stringify(last), otherZone]);
  await query('DELETE FROM address_uses');
  await changed();
  const acmeTls = require('./acmeTls');
  if (row.provider !== 'manual' && certificateNames(row.cert_pem).length > 1) {
    acmeTls.issueAutomatic().catch(err => console.error('[site-move] certificate:', err.message));
  }
}

// --- Who uses which address ---

const KEEP_MS = 10 * 60_000;
const lastWritten = new Map(); // "kind who" → { address, at }

async function remember(kind, who, address) {
  const key = `${kind} ${who}`;
  const last = lastWritten.get(key);
  if (last?.address === address && Date.now() - last.at < KEEP_MS) return;
  lastWritten.set(key, { address, at: Date.now() });
  await query(
    `INSERT INTO address_uses (kind, who, address) VALUES ($1, $2, $3)
     ON CONFLICT (kind, who) DO UPDATE SET address = EXCLUDED.address, seen_at = NOW()`, [kind, String(who).slice(0, 200), address]);
}

// Who a request came from, or null for one that says nothing.
function callerOf(req) {
  const path = req.originalUrl.split('?')[0].replace(/\/$/, '');
  const serial = typeof req.body?.serial_number === 'string' && /^[A-Z0-9-]{1,40}$/i.test(req.body.serial_number.trim()) ? req.body.serial_number.trim().toUpperCase() : null;
  if (path === '/api/v1/extension/heartbeat') {
    const device = req.body?.device_id;
    if (typeof device === 'string' && /^[\w-]{1,100}$/.test(device)) return ['chromebook', device];
    return req.user?.userId ? ['chrome', req.user.userId] : null;
  }
  if (path === '/api/v1/mac-app/check-in') return serial && ['mac', serial];
  if (path === '/api/v1/pc-app/check-in') return serial && ['pc', serial];
  if (path === '/metrics') return ['zabbix', 'zabbix'];
  if (path === '/api/v1/my-lesson/card') return ['card', 'card'];
  const inBrowser = req.user?.userId && !req.user.impersonatedBy && !String(req.get('origin') || '').startsWith('chrome-extension:');
  return inBrowser && req.user.role !== 'student' && !path.startsWith('/api/v1/extension/') ? ['staff', req.user.userId] : null;
}

/** Express: notes the address of every request that was accepted, during a move. */
function watch(req, res, next) {
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    // 25006: a standby that answers for a while has a database it can only read.
    saw(req).catch(err => { if (err.code !== '25006') console.error('[site-move]', err.message); });
  });
  next();
}
async function saw(req) {
  const row = await current();
  if (!row.move_to) return;
  const address = String(req.get('host') || '').toLowerCase().replace(/:\d+$/, '');
  if (address !== row.move_from && address !== row.move_to) return;
  const caller = callerOf(req);
  if (caller) await remember(...caller, address);
}

// Devices that were in use shortly before the move began, but not since then, may
// still come back with the old address.
const DEVICES = `
  SELECT u.kind, u.who, u.address, u.seen_at FROM address_uses u
  UNION ALL
  SELECT 'chromebook', c.device_id, NULL, c.last_seen_at FROM chrome_devices c, tls_config t
  WHERE c.last_seen_at > t.move_started_at - INTERVAL '30 days' AND NOT EXISTS (SELECT 1 FROM address_uses u WHERE u.kind = 'chromebook' AND u.who = c.device_id)
  UNION ALL
  SELECT CASE m.system WHEN 'mac' THEN 'mac' ELSE 'pc' END, m.serial_number, NULL, m.last_seen_at FROM mac_app_devices m, tls_config t
  WHERE m.last_seen_at > t.move_started_at - INTERVAL '30 days'
    AND NOT EXISTS (SELECT 1 FROM address_uses u WHERE u.kind = CASE m.system WHEN 'mac' THEN 'mac' ELSE 'pc' END AND u.who = m.serial_number)`;

// { chromebook: { moved, old, unseen }, … }
async function counts(row) {
  const { rows } = await query(
    `SELECT kind, COUNT(*) FILTER (WHERE address = $1)::int AS moved, COUNT(*) FILTER (WHERE address = $2)::int AS old,
            COUNT(*) FILTER (WHERE address IS NULL)::int AS unseen, MAX(seen_at) FILTER (WHERE address = $2) AS old_seen_at
     FROM (${DEVICES}) d GROUP BY kind`, [row.move_to, row.move_from]);
  return Object.fromEntries(rows.map(({ kind, ...n }) => [kind, n]));
}

// Those that haven't moved, for the list.
async function remaining() {
  const row = moving(await read());
  const { rows } = await query(
    `SELECT d.kind, d.who, d.address IS NULL AS unseen, d.seen_at,
            COALESCE(g.name, m.computer_name, u.full_name) AS name, COALESCE(g.serial_number, CASE WHEN m.serial_number IS NOT NULL THEN d.who END) AS serial_number,
            COALESCE(m.console_user, cu.full_name) AS person
     FROM (${DEVICES}) d
     LEFT JOIN users u ON d.kind IN ('staff', 'chrome') AND u.id::text = d.who
     LEFT JOIN mac_app_devices m ON d.kind IN ('mac', 'pc') AND m.serial_number = d.who
     LEFT JOIN chrome_devices c ON d.kind = 'chromebook' AND c.device_id = d.who
     LEFT JOIN users cu ON cu.id = c.user_id
     LEFT JOIN LATERAL (SELECT device_name AS name, serial_number FROM integration_devices i WHERE d.kind = 'chromebook' AND i.source = 'google_admin' AND i.external_id = d.who LIMIT 1) g ON true
     WHERE (d.address = $1 OR d.address IS NULL) AND d.kind NOT IN ('zabbix', 'card')
     ORDER BY unseen, d.kind, d.seen_at DESC LIMIT 500`, [row.move_from]);
  return rows;
}

// --- What only a person can change, because it is saved outside ClassHawk ---

// key: kept with its tick in move_done. Only what this school uses is listed.
async function byHand() {
  const { rows: [has] } = await query(
    `SELECT EXISTS (SELECT 1 FROM settings WHERE key = 'extension_oauth_client_id' AND value <> '') AS google_admin,
            EXISTS (SELECT 1 FROM mac_app_devices WHERE system = 'mac') AS mac_profile,
            EXISTS (SELECT 1 FROM mac_app_devices WHERE system <> 'mac') AS pc_installer,
            EXISTS (SELECT 1 FROM radius_cert_config WHERE enabled) AS wifi_profile,
            EXISTS (SELECT 1 FROM radius_ha_config WHERE track_freeradius) AS wifi_password,
            EXISTS (SELECT 1 FROM vpn_config WHERE scep_enabled) AS vpn_profile,
            EXISTS (SELECT 1 FROM student_cards WHERE replaced_at IS NULL AND ends_on >= CURRENT_DATE) AS student_cards`);
  return Object.keys(has).filter(key => has[key]);
}

// DHCP options and DNS records in which someone typed the old name. The record of
// the old name itself isn't one of them: it stays until the end. Both can hold a name
// with a dot at the end, in capitals or in a longer value such as a web address.
async function typedIn(row) {
  const { rows } = await query(
    `SELECT 'dhcp' AS place, COALESCE(option_label, option_name) AS name, option_data AS value FROM dhcp_options WHERE is_active
     UNION ALL SELECT 'dhcpv6', COALESCE(option_label, option_name), option_data FROM dhcp_options_v6 WHERE is_active
     UNION ALL SELECT 'dns', CASE WHEN r.name = '@' THEN z.name ELSE r.name || '.' || z.name END, r.value
       FROM dns_zone_records r JOIN dns_zones z ON z.id = r.zone_id WHERE r.is_active AND z.is_active AND r.type <> 'A' AND r.type <> 'AAAA'`);
  return rows.filter(r => holdsName(r.value, row.move_from));
}
// Not in a longer name, such as old.example.org in my-old.example.org.
const holdsName = (value, name) => (String(value).toLowerCase().match(/[a-z0-9.-]+/g) || []).some(word => word.replace(/^\.+|\.+$/g, '') === name);

const TICKS = ['google_sign_in', 'google_admin', 'mac_profile', 'pc_installer', 'wifi_profile', 'wifi_password', 'vpn_profile', 'student_cards'];
async function tick(key, done) {
  if (!TICKS.includes(key)) throw new MoveError('Unknown step');
  moving(await read());
  await query(done ? "UPDATE tls_config SET move_done = move_done || jsonb_build_object($1::text, NOW())" : 'UPDATE tls_config SET move_done = move_done - $1::text', [key]);
  forget();
}

// Someone signed in with Google at the new address, so Google knows it.
async function googleWorked(host) {
  const row = await current();
  if (row.move_to && host === row.move_to && !row.move_done?.google_sign_in) await tick('google_sign_in', true);
}

// Servers whose own address in .env is the old name. They need its DNS record.
async function serversOnOldName(row) {
  const { rows } = await query('SELECT hostname, api_url FROM nodes WHERE is_active AND api_url IS NOT NULL');
  return rows.filter(n => hostOf(n.api_url) === row.move_from).map(n => n.hostname);
}

async function status() {
  const row = await read();
  const base = {
    domain: row.domain || null, https: !!(row.enabled && row.domain && row.cert_pem), cert_expires_at: row.cert_expires_at, last_move: row.last_move,
  };
  if (!row.move_to) return { ...base, move: null };
  const { getGoogleConfig } = require('./googleSignIn');
  const [google, hand, uses, servers, typed] = await Promise.all([getGoogleConfig(), byHand(), counts(row), serversOnOldName(row), typedIn(row)]);
  const covered = certificateNames(row.cert_pem);
  return {
    ...base,
    move: {
      from: row.move_from, to: row.move_to, started_at: row.move_started_at, switched_at: row.move_switched_at,
      certificate: covered.includes(row.move_from) && covered.includes(row.move_to),
      provider: row.provider, error: row.last_error,
      records: (row.manual_challenge?.records || []).map(({ recordName, recordValue }) => ({ recordName, recordValue })),
      google: !!google.clientId, done: row.move_done, by_hand: hand, typed_in: typed, uses, servers_on_old_name: servers,
    },
  };
}

module.exports = {
  MoveError, cleanDomain, hostOf, parentOf, names, namesOf, certNames, certificateNames, holdsName, forDevices, current, forget,
  start, checkDns, compareDns, reach, isToken, addOwnRecord, switchTo, goBack, cancel, finish,
  watch, callerOf, remaining, tick, googleWorked, status,
};
