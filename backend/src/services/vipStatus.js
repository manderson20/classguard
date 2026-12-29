// Which server holds the shared (VRRP) address, and is every server running
// the same VRRP settings?
//
// nodes.vrrp_state only says what keepalived last announced, and it lives in
// the primary's database, so it goes stale exactly when a failover happens.
// Instead each host reports what is really there once a minute
// (infrastructure/keepalived/sync-keepalived.sh -> POST /ha/vip-local): whether
// the address is on one of its interfaces, whether keepalived is running, and
// the config file in use. The report stays in that server's memory, and whoever
// opens the HA page asks every server for theirs. Nothing is written to the
// database, so this also works from a standby while the primary is down.
//
// The VRRP password never leaves its server. Servers exchange an HMAC of it,
// keyed with the cluster secret, and the browser only gets "matches or not".

const crypto = require('crypto');
const axios  = require('axios');
const config = require('../config');
const { getHaConfig, getNodes, generateKeepalived } = require('./keepalived');
const { clusterInternalSecret } = require('./metricsHistory');

const STALE_SECONDS = 180; // hosts report every minute
const GRACE_SECONDS = 180; // time for a saved change to reach every server

const SETTING_LABELS = {
  address:   'shared address',
  interface: 'network interface',
  instance:  'instance name',
  router_id: 'virtual router ID',
  interval:  'advert interval',
  password:  'password',
};

function parseKeepalivedConf(text) {
  const conf = String(text || '').replace(/#.*$/gm, '');
  const find = (re) => conf.match(re)?.[1] ?? null;
  return {
    address:   find(/virtual_ipaddress\s*\{\s*(\S+)/),
    interface: find(/^\s*interface\s+(\S+)/m),
    instance:  find(/vrrp_instance\s+(\S+)/),
    router_id: find(/virtual_router_id\s+(\S+)/),
    interval:  find(/advert_int\s+(\S+)/),
    password:  find(/auth_pass\s+(\S+)/),
  };
}

function hidePassword(settings, secret) {
  const password = settings.password &&
    crypto.createHmac('sha256', secret).update(`vrrp-password:${settings.password}`).digest('hex');
  return { ...settings, password };
}

// ---------------------------------------------------------------------------
// This server's own report
// ---------------------------------------------------------------------------
let local = null;

function recordLocalReport({ holds, running, conf }) {
  local = { at: Date.now(), holds: holds === true, running: running === true, settings: parseKeepalivedConf(conf) };
}

// keepalived announces a change the moment it happens. Without this, both the
// old and the new holder would claim the address until their next report.
function noteStateChange(state) {
  if (local) local.holds = state === 'MASTER';
}

async function getLocalReport() {
  if (!local) return { reported: false };
  return {
    reported:    true,
    age_seconds: Math.round((Date.now() - local.at) / 1000),
    holds:       local.holds,
    running:     local.running,
    settings:    hidePassword(local.settings, await clusterInternalSecret()),
  };
}

// ---------------------------------------------------------------------------
// The whole cluster
// ---------------------------------------------------------------------------
async function fetchReport(node, secret) {
  if (node.node_id === config.node.id) return getLocalReport();
  if (!node.api_url) return { problem: 'unreachable' };
  try {
    const { data } = await axios.get(`${node.api_url}/api/v1/ha/vip-report`, {
      headers: { 'x-internal-secret': secret },
      timeout: 4000,
    });
    return data;
  } catch (err) {
    const status = err.response?.status;
    if (status === 404) return { problem: 'needs_update' };
    if (status === 401 || status === 403) return { problem: 'refused' };
    return { problem: 'unreachable' };
  }
}

function describeNode(node, report, expected, settingsAgeSeconds) {
  const base = { node_id: node.node_id, name: node.hostname || node.node_id, ha_role: node.ha_role };
  if (report.problem) return { ...base, status: report.problem };
  if (!report.reported) return { ...base, status: 'no_report' };
  if (report.age_seconds > STALE_SECONDS) return { ...base, status: 'stale', age_seconds: report.age_seconds };

  const differences = Object.keys(SETTING_LABELS)
    .filter(k => (report.settings?.[k] ?? null) !== (expected[k] ?? null))
    .map(k => SETTING_LABELS[k]);
  return {
    ...base,
    status:      'ok',
    age_seconds: report.age_seconds,
    holds:       report.holds === true,
    running:     report.running === true,
    settings:    !differences.length ? 'match' : settingsAgeSeconds < GRACE_SECONDS ? 'updating' : 'differ',
    differences,
  };
}

const list = (names) => new Intl.ListFormat('en').format(names);

// Only claims "nobody holds it" when every server answered. A server that
// can't be asked might be the one holding it.
function findAlerts(nodes) {
  const alerts  = [];
  const add     = (level, message) => alerts.push({ level, message });
  const known   = nodes.filter(n => n.status === 'ok');
  const unknown = nodes.filter(n => n.status !== 'ok');
  const holders = known.filter(n => n.holds);

  if (holders.length > 1) {
    add('critical', `${list(holders.map(n => n.name))} hold the shared address at the same time. They probably can't see each other's VRRP messages, so check the network between them.`);
  } else if (!holders.length && known.length && !unknown.length) {
    add('critical', 'No server holds the shared address, so nothing answers on it.');
  } else if (!holders.length) {
    add('warning', known.length
      ? `None of the servers that answered hold the shared address. Couldn't check ${list(unknown.map(n => n.name))}.`
      : 'No server has reported yet, so the holder is unknown. Servers report once a minute.');
  }
  for (const n of known) {
    if (!n.running) add('warning', `keepalived isn't running on ${n.name}, so it can't take over the shared address.`);
    if (n.settings === 'differ') {
      add('warning', `${n.name} is using a different ${list(n.differences)} than the saved settings, so failover may not work.`);
    }
  }
  return alerts;
}

async function getClusterVipStatus() {
  const cfg = await getHaConfig();
  if (!cfg.vip_address) return { configured: false };

  const [nodes, secret] = await Promise.all([getNodes(), clusterInternalSecret()]);
  const expected    = hidePassword(parseKeepalivedConf(generateKeepalived(cfg)), secret);
  const settingsAge = (Date.now() - new Date(cfg.updated_at).getTime()) / 1000;
  const reports     = await Promise.all(nodes.map(n => fetchReport(n, secret)));
  const described   = nodes.map((n, i) => describeNode(n, reports[i], expected, settingsAge));

  return {
    configured:  true,
    vip_address: cfg.vip_address,
    holders:     described.filter(n => n.holds).map(n => n.name),
    alerts:      findAlerts(described),
    nodes:       described,
  };
}

// Reports are for the other servers in the cluster only.
async function isClusterSecret(value) {
  const secret = await clusterInternalSecret();
  if (!secret || typeof value !== 'string') return false;
  const digest = (s) => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(digest(value), digest(secret));
}

module.exports = {
  recordLocalReport, noteStateChange, getLocalReport, getClusterVipStatus, isClusterSecret,
  parseKeepalivedConf, hidePassword, describeNode, findAlerts,
};
