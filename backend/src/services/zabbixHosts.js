// The Zabbix template can be on several hosts: one for the shared address and
// one for each server. They all get the same numbers, so without this every
// problem would give an alarm on each. One host for each Zabbix server raises
// them. The others get copy = 1, and the template opens no alarms there.
//
// A missed alarm is worse than a repeated one: whenever it isn't clear, a host
// raises alarms. The list is in the database, so every ClassGuard server makes
// the same choice, also after a restart or a failover. A standby can't add to it.
const fs = require('fs');
const { query } = require('../db');

const GONE = '15 minutes'; // then another host takes over

// 2: named after the shared address, 0: named after one server.
function rank(host, servers) {
  const has = (word) => word && new RegExp(`(^|[^a-z0-9])${word.toLowerCase().replace(/[^a-z0-9]/g, '\\$&')}([^a-z0-9]|$)`).test(host.toLowerCase());
  if (['vip', 'shared', 'cluster'].some(has)) return 2;
  return servers.some(has) ? 0 : 1;
}

// Docker can hide who is calling behind its own gateway. Two Zabbix servers
// would then look like one.
function gateways() {
  try {
    return fs.readFileSync('/proc/net/route', 'utf8').split('\n').map(l => l.split('\t')).filter(f => f[1] === '00000000' && f[2])
      .map(f => f[2].match(/../g).reverse().map(h => parseInt(h, 16)).join('.'));
  } catch { return []; }
}
const HIDDEN = new Set(['127.0.0.1', '::1', ...gateways()]);

// In the order they are chosen.
const BEST = 'rank DESC, first_seen, host';

// 1 when another host raises the alarms. host is empty on a template from
// before 0.57.5, which has no use for the answer.
async function isCopy(ip, host) {
  const source = String(ip || '').replace(/^::ffff:/, '');
  const name = String(host || '').trim().slice(0, 128);
  if (!name || !source || HIDDEN.has(source)) return 0;
  try {
    const { rows: nodes } = await query('SELECT node_id, hostname FROM nodes');
    const mine = rank(name, nodes.flatMap(n => [n.node_id, n.hostname]));
    await query(
      `INSERT INTO zabbix_hosts (source, host, rank) VALUES ($1, $2, $3)
       ON CONFLICT (source, host) DO UPDATE SET rank = EXCLUDED.rank, seen_at = NOW(),
         asking_since = CASE WHEN zabbix_hosts.seen_at < NOW() - INTERVAL '5 minutes' THEN NOW() ELSE zabbix_hosts.asking_since END`,
      [source, name, mine]
    ).catch((err) => { if (err.code !== '25006') throw err; }); // read-only: a standby
    await query(`DELETE FROM zabbix_hosts WHERE source = $1 AND seen_at < NOW() - INTERVAL '7 days'`, [source]).catch(() => {});
    // After ClassGuard was down, give the chosen host time to come back first.
    const { rows: [best] } = await query(
      `SELECT host, rank FROM zabbix_hosts
       WHERE source = $1 AND (host = $2 OR seen_at > NOW() - $3::interval
         OR EXISTS (SELECT 1 FROM zabbix_hosts me WHERE me.source = $1 AND me.host = $2 AND me.asking_since > NOW() - $3::interval AND me.first_seen < me.asking_since))
       ORDER BY ${BEST} LIMIT 1`, [source, name, GONE]);
    return best && best.host !== name && best.rank >= mine ? 1 : 0;
  } catch (err) {
    console.error('[zabbix] choosing a host:', err.message);
    return 0;
  }
}

// For Integrations > Zabbix: the hosts of each Zabbix server, the one with the alarms first.
async function list() {
  const { rows } = await query(
    `SELECT source, array_agg(host ORDER BY ${BEST}) AS hosts FROM zabbix_hosts WHERE seen_at > NOW() - $1::interval GROUP BY source ORDER BY source`, [GONE]);
  return rows.map(r => ({ source: r.source, alarms: r.hosts[0], others: r.hosts.slice(1) }));
}

// The same totals for a host without alarms. Its servers, subnets and syncs get
// another item name, so graphs that go by name don't show each of them twice.
function answer(totals, copy, lists) {
  const out = { ...totals, copy };
  for (const name of lists) {
    if (out[name]) out[name] = out[name].map(row => ({ ...row, copy: copy ? ' (copy)' : '' }));
  }
  return out;
}

module.exports = { rank, isCopy, list, answer };
