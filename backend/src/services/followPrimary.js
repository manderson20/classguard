// Lets a standby follow the new primary after another standby took over.
//
// Its database copies from one address. When the server there is gone, nothing tells
// it where to go on: what it has of the cluster is the old primary's last word. So it
// asks the other servers, like services/replaced.js does for an old primary. Copies
// of one database share its identity, and every takeover raises the timeline.
//
//  - It only follows a server that is the only one to say it's the primary, with the
//    same identity and a later timeline. With two of them it follows neither.
//  - The new primary says over the encrypted connection whether this server can go on
//    from what it has. It can't if it has changes that the new primary never got.
//  - Then only a new copy helps. That replaces this server's data, so a person has to
//    click Join Cluster for it. Nothing here deletes anything.
const axios  = require('axios');
const { pool } = require('../db');
const config = require('../config');
const clusterLink = require('./clusterLink');
const copyAccess  = require('./copyAccess');
const replaced    = require('./replaced');

const EVERY_MS = 10_000;
const TWICE    = 2;  // the same answer this many times in a row before anything changes
const STOPPED  = 30; // rounds without copying from a primary that answers

// 'ok', 'waiting' (for the primary), 'two_primaries' or 'needs_copy'
let status = { state: 'ok' };
let last = { key: '', times: 0 }, stoppedFor = 0;

// Postgres writes a position as two hexadecimal halves.
const position = (lsn) => { const [high, low] = String(lsn).split('/').map(h => BigInt(`0x${h}`)); return (high << 32n) + low; };

// → { cluster, timeline, source, streaming } of this standby, or null on a primary
async function own() {
  const { rows: [row] } = await pool.query(
    `SELECT (SELECT system_identifier::text FROM pg_control_system()) AS id,
            GREATEST((SELECT timeline_id FROM pg_control_checkpoint()), (SELECT received_tli FROM pg_stat_wal_receiver)) AS timeline,
            GREATEST(pg_last_wal_receive_lsn(), pg_last_wal_replay_lsn())::text AS position,
            (SELECT status FROM pg_stat_wal_receiver) = 'streaming' AS streaming,
            current_setting('primary_conninfo') AS conninfo
      WHERE pg_is_in_recovery()`);
  if (!row) return null;
  return { cluster: replaced.clusterOf(row.id), timeline: row.timeline, position: row.position, streaming: !!row.streaming,
    source: /(?:^|\s)host='?([^\s']+)/.exec(row.conninfo)?.[1] || null, conninfo: row.conninfo };
}

// answers: what the other servers' role-check said, with the host each was asked at.
function decide(me, answers) {
  const primaries = answers.filter(a => a && a.in_recovery === false && !a.replaced && a.cluster === me.cluster);
  if (primaries.length > 1) return { state: 'two_primaries', names: primaries.map(p => p.node_id).sort() };
  const [primary] = primaries;
  if (!primary) return { state: me.streaming ? 'ok' : 'waiting' };
  if (primary.host === me.source) return { state: me.streaming ? 'ok' : 'stopped', primary };
  return primary.timeline > me.timeline ? { state: 'follow', primary } : { state: me.streaming ? 'ok' : 'waiting' };
}

const PASSWORD = /(?:^|\s)password=('(?:[^'\\]|\\.)*'|\S+)/;
const PASSWORD_FILE = 'copy-password'; // in the database's own folder

// The setting for another address, without the password: Postgres writes this
// setting to its log when it changes. password is null if it's in the file already.
function connectionTo(conninfo, host, folder) {
  const password = PASSWORD.exec(conninfo)?.[1].replace(/^'([^]*)'$/, '$1').replace(/\\(.)/g, '$1') ?? null;
  return { password, conninfo: `${conninfo.replace(PASSWORD, '').replace(/(^|\s)(host|passfile)=('[^']*'|\S+)/g, '').trim()} host=${host} passfile=${folder}/${PASSWORD_FILE}` };
}

// Points this server's database at another address. It notices at once, without a restart.
async function switchTo(me, host) {
  const client = await pool.connect();
  const run = async (template, ...values) => {
    const { rows: [{ sql }] } = await client.query(`SELECT format($1, VARIADIC $2::text[]) AS sql`, [template, values]);
    await client.query(sql);
  };
  try {
    await client.query('SET log_min_error_statement = panic'); // no password in the log if this fails
    const { rows: [{ folder }] } = await client.query(`SELECT current_setting('data_directory') AS folder`);
    const { password, conninfo } = connectionTo(me.conninfo, host, folder);
    if (password !== null) {
      const line = Buffer.from(`*:*:*:*:${password.replace(/[\\:]/g, '\\$&')}\n`).toString('base64');
      await run(`COPY (SELECT %L) TO PROGRAM 'umask 077; base64 -d > ${PASSWORD_FILE}'`, line);
    }
    await run('ALTER SYSTEM SET primary_conninfo = %L', conninfo);
    await run('ALTER SYSTEM SET primary_slot_name = %L', copyAccess.slotOf(config.node.id));
    await client.query('SELECT pg_reload_conf()');
  } finally {
    await client.query('RESET log_min_error_statement').catch(() => {});
    client.release();
  }
}

async function check() {
  const me = await own();
  if (!me) { status = { state: 'ok' }; return; }
  const { rows: nodes } = await pool.query(
    'SELECT node_id, hostname, api_url FROM nodes WHERE node_id IS NOT NULL AND node_id <> $1 AND api_url IS NOT NULL', [config.node.id]);
  const answers = await Promise.all(nodes.map(node =>
    axios.get(`${node.api_url}/api/v1/ha/role-check`, { timeout: 3000 }).then(
      ({ data }) => (data.node_id === node.node_id ? { ...data, node, host: copyAccess.hostOf(node.api_url) } : null), () => null)));

  const found = decide(me, answers);
  const key = `${found.state} ${found.primary?.node_id} ${found.names}`;
  last = { key, times: last.key === key ? last.times + 1 : 1 };
  stoppedFor = found.state === 'stopped' ? stoppedFor + 1 : 0;
  if (last.times < TWICE) return;

  if (found.state === 'two_primaries') status = { state: 'two_primaries', names: found.names };
  else if (found.state === 'follow') await follow(me, found.primary);
  else if (found.state === 'stopped') {
    // It was told that it can go on from here, or always copied from there, and it doesn't work.
    if (stoppedFor >= STOPPED) status = { state: 'needs_copy', primary: found.primary.node_id };
    else if (status.state !== 'needs_copy') status = { state: 'waiting' };
  } else status = { state: found.state };
}

async function follow(me, primary) {
  const { data } = await clusterLink.callServer(primary.node, {
    method: 'post', path: '/api/v1/ha/follow', data: { node_id: config.node.id, timeline: me.timeline, position: me.position } });
  if (!data.possible) {
    if (status.state !== 'needs_copy') console.error(`[ha] ${primary.node_id} is the primary now, but this server has changes that it never got. Use Join Cluster here to copy its database.`);
    status = { state: 'needs_copy', primary: primary.node_id };
    return;
  }
  await switchTo(me, primary.host);
  console.log(`[ha] ${primary.node_id} took over as primary. This server copies its database from there now.`);
  status = { state: 'waiting' };
}

// On the new primary, for a standby that wants to follow it. Where it left that
// standby's timeline is in the history file of its own.
async function prepareFor({ node_id, timeline, position: at }) {
  if (!Number.isInteger(timeline) || !/^[0-9A-F]{1,8}\/[0-9A-F]{1,8}$/i.test(at)) return null;
  const { rows: [node] } = await pool.query(`SELECT node_id, api_url FROM nodes WHERE node_id = $1 AND ha_role = 'standby'`, [node_id]);
  const mine = await replaced.identity();
  if (!node || !mine || replaced.getState() === 'replaced') return null;
  let possible = timeline === mine.timeline;
  if (timeline < mine.timeline) {
    const { rows: [{ text }] } = await pool.query('SELECT pg_read_file($1) AS text',
      [`pg_wal/${mine.timeline.toString(16).toUpperCase().padStart(8, '0')}.history`]);
    possible = canContinue(text, timeline, at);
  }
  if (possible) {
    await keepFor(node.node_id);
    await copyAccess.allow(node.api_url);
    await copyAccess.reload();
  }
  return { possible };
}

// The history has a line for each timeline that was left: its number and where.
function canContinue(history, timeline, at) {
  const line = history.split('\n').map(l => l.trim().split(/\s+/)).find(([id]) => Number(id) === timeline);
  return !!line && position(at) <= position(line[1]);
}

// From now on Postgres keeps what this standby hasn't copied yet.
const keepFor = (nodeId) => pool.query(
  `SELECT pg_create_physical_replication_slot($1, true)
    WHERE NOT EXISTS (SELECT 1 FROM pg_replication_slots WHERE slot_name = $1)`, [copyAccess.slotOf(nodeId)]);

// Right after this server was promoted. Not for a server that has been off for a
// while: Postgres would keep everything for it until the disk is full.
async function keepForOthers() {
  const { rows } = await pool.query(
    `SELECT node_id FROM nodes WHERE node_id <> $1 AND ha_role = 'standby' AND is_active AND last_seen > NOW() - INTERVAL '1 hour'`, [config.node.id]);
  for (const { node_id } of rows) await keepFor(node_id).catch(err => console.warn(`[ha] nothing is kept for ${node_id}:`, err.message));
}

function start() {
  const run = async () => {
    await check().catch(err => console.warn('[ha] looking for the primary failed:', err.message));
    setTimeout(run, EVERY_MS);
  };
  run();
}

module.exports = { start, check, decide, canContinue, connectionTo, prepareFor, keepForOthers, getStatus: () => status };
