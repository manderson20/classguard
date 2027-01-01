// Passwords, tokens and keys ClassGuard has to be able to read again, scrambled in
// the database: a copy of the database, such as a restore point, doesn't show them.
//
// Nothing else has to know. They are saved as they are, this finds them within a
// minute and scrambles them, and db/index.js opens them in every query. A new one
// needs a line in TABLES, or a settings key that SECRET_KEY matches. In SQL, never
// compare or search one: read it and compare it in JavaScript.
//
// The key comes from JWT_SECRET, which every server of a cluster shares. The
// primary starts only once every other server has said that it can read them too, so
// a server that still has an older version isn't left without passwords.
const { pool } = require('../db');
const config = require('../config');
const clusterLink = require('./clusterLink');
const { MARK, lock, fingerprint } = require('./secretBox');

const AGREED = 'scrambled_with'; // the fingerprint every server agreed on
const NEXT = 'scramble_next'; // of the JWT_SECRET a restored backup brought, until .env has it
const SECRET_KEY = /secret|password|passphrase|token$|api_key|service_account_json/;
const NOT_SECRET = /_(only|at|off|sealed)$/; // about a secret, or scrambled by its own service

const TABLES = [
  { table: 'settings', id: 'key', columns: ['value'],
    where: `key ~ '${SECRET_KEY.source}' AND key !~ '${NOT_SECRET.source}'`, name: row => row.id.replace(/_/g, ' ') },
  { table: 'api_tokens', columns: ['token'], label: 'name', name: row => `API token ${row.label}` },
  { table: 'network_controllers', columns: ['password', 'api_key'], label: 'name', name: row => `network controller ${row.label}` },
  { table: 'oneroster_sources', columns: ['client_secret'], label: 'name', name: row => `OneRoster source ${row.label}` },
  { table: 'radius_nas', columns: ['shared_secret'], label: 'name', name: row => `RADIUS client ${row.label}` },
  { table: 'radius_ha_config', columns: ['vrrp_auth_password'], name: () => 'shared address password' },
  { table: 'radius_cert_config', columns: ['ca_private_key_pem', 'scep_challenge'], name: () => 'Wi-Fi certificate key' },
  { table: 'tls_config', columns: ['cloudflare_api_token', 'route53_secret_access_key', 'account_key_pem', 'privkey_pem'], name: () => 'web certificate' },
  { table: 'vpn_config', columns: ['ca_private_key_pem', 'scep_challenge'], name: () => 'VPN certificate key' },
  { table: 'mac_app_config', columns: ['enrollment_key'], name: () => 'Mac app key' },
  { table: 'pc_app_config', columns: ['enrollment_key'], name: () => 'Windows and Linux app key' },
];

const fingerprintSetting = async (key) => (await pool.query('SELECT value FROM settings WHERE key = $1', [key])).rows[0]?.value || null;

// Every stored secret: { table, id, column, name, value, scrambled }. The value is
// empty when it was scrambled with another key.
async function all() {
  const found = [];
  for (const { table, id = 'id', columns, where = 'TRUE', label, name } of TABLES) {
    for (const column of columns) {
      const { rows } = await pool.query(
        `SELECT ${id} AS id, ${label || 'NULL'} AS label, ${column} AS value, ${column} LIKE '${MARK}%' AS scrambled
           FROM ${table} WHERE ${where} AND ${column} <> ''`);
      for (const row of rows) found.push({ table, idColumn: id, column, id: row.id, value: row.value, scrambled: row.scrambled, name: name(row) });
    }
  }
  return found;
}
// Only if nobody changed it in the meantime.
const replace = ({ table, idColumn, column, id }, from, to) =>
  pool.query(`UPDATE ${table} SET ${column} = $1 WHERE ${idColumn} = $2 AND ${column} = $3`, [to, id, from]);

// Servers that can't read scrambled text yet, or didn't answer.
async function notReady() {
  const { rows } = await pool.query('SELECT node_id, api_url FROM nodes WHERE node_id <> $1 AND is_active', [config.node.id]);
  const mine = fingerprint();
  const answers = await Promise.all(rows.map(async (node) => {
    const id = await clusterLink.callServer(node, { path: '/api/v1/ha/link-check', timeout: 4000 }).then(({ data }) => data.secrets_id, () => null);
    return id === mine ? null : node.node_id;
  }));
  return answers.filter(Boolean);
}

// The servers still to wait for. None once they all agreed.
async function waitFor() {
  if (await fingerprintSetting(AGREED) === fingerprint()) return [];
  const waiting = await notReady();
  if (!waiting.length) await setting(AGREED, fingerprint());
  return waiting;
}
const setting = (key, value) => pool.query(
  `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [key, value]);

// The database keeps the old text in the table's file until the table is written
// again. Gives up quickly when something else uses the table, and tries again later.
const toRewrite = new Set();
async function rewrite() {
  for (const table of [...toRewrite]) {
    const client = await pool.connect();
    try {
      await client.query(`SET lock_timeout = '2s'`);
      await client.query(`VACUUM (FULL) ${table}`);
      toRewrite.delete(table);
    } catch (err) {
      if (err.code !== '55P03') { toRewrite.delete(table); console.warn(`[secrets] ${table} not rewritten:`, err.message); }
    } finally {
      await client.query('RESET lock_timeout').then(() => client.release(), (err) => client.release(err));
    }
  }
}

// Every minute, on the primary.
let waiting = [], reported = '', busy = null;
function sweep() {
  busy ||= run().finally(() => { busy = null; });
  return busy;
}
async function run() {
  const next = await fingerprintSetting(NEXT);
  if (next && next !== fingerprint()) return;
  if (next) await pool.query('DELETE FROM settings WHERE key = $1', [NEXT]);
  waiting = await waitFor();
  const secrets = await all();
  for (const secret of waiting.length ? [] : secrets.filter(s => !s.scrambled)) {
    await replace(secret, secret.value, lock(secret.value));
    toRewrite.add(secret.table);
  }
  const unreadable = namesOf(secrets);
  if (unreadable.join() !== reported) {
    reported = unreadable.join();
    if (reported) console.error(`[secrets] scrambled with another JWT_SECRET, so these can't be read: ${unreadable.join(', ')}`);
  }
  await rewrite();
}
const namesOf = (secrets) => [...new Set(secrets.filter(s => s.scrambled && s.value === '').map(s => s.name))];

// After a backup was restored that came with the JWT_SECRET of another server. It
// goes into .env next, and would leave everything scrambled until then unreadable. So
// nothing stays scrambled until this server runs with it.
async function pauseFor(secret) {
  const next = fingerprint(secret);
  if (next === fingerprint()) return;
  await setting(NEXT, next);
  await busy?.catch(() => {});
  for (const s of await all()) {
    if (s.scrambled && s.value !== '') {
      await pool.query(`UPDATE ${s.table} SET ${s.column} = $1 WHERE ${s.idColumn} = $2`, [s.value, s.id]);
    }
  }
}

// For System Health and Zabbix.
async function status() {
  const secrets = await all();
  const next = await fingerprintSetting(NEXT);
  return {
    scrambled: secrets.filter(s => s.scrambled && s.value !== '').length,
    readable: secrets.filter(s => !s.scrambled).length,
    unreadable: namesOf(secrets),
    waiting,
    needs_env: !!next && next !== fingerprint(),
  };
}

module.exports = { SECRET_KEY, TABLES, AGREED, NEXT, sweep, pauseFor, status };
