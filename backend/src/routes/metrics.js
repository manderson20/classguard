/**
 * /metrics endpoint — Zabbix HTTP agent item format.
 *
 * This endpoint is per-node: nginx on every cluster member answers it
 * locally (default_server, all interfaces — not just the VIP), and each
 * node's own API container reports its own process/DNS/HA stats, including
 * its current VRRP role (vrrp_state / is_vrrp_master). Polling only the VIP
 * tells you "the service is up", but since the VIP always resolves to
 * whichever node currently holds MASTER, it can never show you a failover —
 * for that you need each node's real IP monitored as its own Zabbix host.
 * The Zabbix template "ClassGuard system by HTTP" covers that through
 * /metrics/system instead, which reports every server from one address.
 *
 * Manual Zabbix configuration (only for numbers the template leaves out):
 *   Item type:  HTTP agent
 *   URL:        https://<node-ip-or-vip>/metrics
 *   Headers:    X-Metrics-Token: <token from Integrations ▸ Zabbix>
 *   Preprocessing: JSONPath $.<metric key> (leave "Convert to JSON" off —
 *   it wraps the body in {header,body} and breaks the JSONPath)
 *
 * Each metric key matches a Zabbix item key you create on the host.
 */

const express = require('express');
const router  = express.Router();
const { isServerList } = require('../services/hostConfig');
const { pool }  = require('../db');
const redis     = require('../redis');
const os        = require('os');
const crypto    = require('crypto');
const { rateLimit } = require('express-rate-limit');
const { authenticate } = require('../middleware/auth');
const { requirePermission, localOnly } = require('../middleware/permissions');
const metricsHistory = require('../services/metricsHistory');
const systemMetrics = require('../services/systemMetrics');
const zabbixStatus = require('../services/zabbixStatus');
const zabbixHosts = require('../services/zabbixHosts');
const kea = require('../services/kea');
const { getResourceUsage } = require('../services/systemResources');
const config = require('../config');

// Rate limiter for metrics endpoints — 300/min: Zabbix hosts from
// before the system template send one request per metric key, 60+ a minute.
const metricsLimiter = rateLimit({ windowMs: 60_000, max: 300, standardHeaders: true, legacyHeaders: false });

const DNS_STREAM = 'classguard:dns-log';

// ---------------------------------------------------------------------------
// Token auth middleware — metrics endpoint uses a simple shared secret
// so Zabbix doesn't need a JWT/session
// ---------------------------------------------------------------------------
// True when the request carries a valid metrics-style credential: the
// cluster-internal secret (same node-to-node trust as the /ha relays — the
// primary's wallboard sampler polls peers this way), the configured metrics
// token, or, when no token was presented, a localhost origin.
const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
const sameSecret = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

async function hasValidMetricsCredential(req) {
  const internal = req.headers['x-internal-secret'];
  if (internal) {
    // Same-host services present this node's own INTERNAL_SECRET; cluster
    // peers present the replicated settings.internal_secret (the two match
    // only on the node the setting originated from).
    if (process.env.INTERNAL_SECRET && internal === process.env.INTERNAL_SECRET) return true;
    const { rows } = await pool.query(
      `SELECT value FROM settings WHERE key = 'internal_secret'`
    );
    if (rows[0]?.value && internal === rows[0].value) return true;
  }

  const token = req.headers['x-metrics-token'] || req.query.token;
  if (!token) {
    const ip = req.ip || req.connection.remoteAddress;
    return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  }

  const { rows } = await pool.query(
    `SELECT value FROM settings WHERE key = 'zabbix_metrics_token'`
  );
  const stored = rows[0]?.value;
  return Boolean(stored) && sameSecret(token, stored);
}

async function metricsAuth(req, res, next) {
  try {
    if (await hasValidMetricsCredential(req)) return next();
    const token = req.headers['x-metrics-token'] || req.query.token;
    res.status(401).json({ error: token ? 'Invalid token' : 'X-Metrics-Token header required' });
  } catch {
    res.status(500).json({ error: 'Auth check failed' });
  }
}

// ---------------------------------------------------------------------------
// Metrics collection
// ---------------------------------------------------------------------------

async function collectMetrics() {
  const memUsage   = process.memoryUsage();
  const loadAvg    = os.loadavg();
  const freemem    = os.freemem();
  const totalmem   = os.totalmem();
  const uptimeSec  = process.uptime();
  const resources  = getResourceUsage(); // adds disk usage, which os.* alone can't provide

  // DNS query counts from TimescaleDB (last 60s and last 24h)
  const { rows: dnsRows } = await pool.query(`
    SELECT
      COUNT(*) FILTER (WHERE queried_at > NOW() - INTERVAL '60 seconds')   AS queries_last_60s,
      COUNT(*) FILTER (WHERE queried_at > NOW() - INTERVAL '60 seconds'
                         AND action = 'blocked')                            AS blocked_last_60s,
      COUNT(*) FILTER (WHERE queried_at > NOW() - INTERVAL '24 hours')     AS queries_24h,
      COUNT(*) FILTER (WHERE queried_at > NOW() - INTERVAL '24 hours'
                         AND action = 'blocked')                            AS blocked_24h
    FROM dns_logs
    WHERE queried_at > NOW() - INTERVAL '24 hours'
  `);
  const dns = dnsRows[0] || {};

  const q60   = parseInt(dns.queries_last_60s, 10) || 0;
  const b60   = parseInt(dns.blocked_last_60s, 10)  || 0;
  const q24h  = parseInt(dns.queries_24h, 10)       || 0;
  const b24h  = parseInt(dns.blocked_24h, 10)        || 0;

  // Active students (device registrations in Redis, last 5min)
  let activeStudents = 0;
  try {
    const keys = await redis.keys('device:*');
    activeStudents = keys.length;
  } catch { /* redis unavailable */ }

  // Redis stream backlog (unprocessed log entries)
  let streamLen = 0;
  try {
    streamLen = await redis.xlen(DNS_STREAM);
  } catch { /* ignore */ }

  // PostgreSQL connection pool stats
  const { rows: pgRows } = await pool.query(`
    SELECT
      count(*) AS total_connections,
      count(*) FILTER (WHERE state = 'active') AS active_connections,
      count(*) FILTER (WHERE state = 'idle')   AS idle_connections
    FROM pg_stat_activity
    WHERE datname = current_database()
  `).catch(() => ({ rows: [{}] }));
  const pg = pgRows[0] || {};

  // Storage growth — total DB size, the browsing-log hypertable size
  // (hypertable_size includes compressed chunks), and the age of the oldest
  // DNS log so retention can be verified as *working*, not just inferred
  // from disk headroom. All cheap catalog lookups.
  const { rows: storageRows } = await pool.query(`
    SELECT pg_database_size(current_database())                      AS db_bytes,
           hypertable_size('dns_logs')                               AS dns_logs_bytes,
           EXTRACT(DAY FROM NOW() - (SELECT MIN(queried_at) FROM dns_logs))::int AS dns_logs_oldest_days
  `).catch(() => ({ rows: [{}] }));
  const storage = storageRows[0] || {};

  // NTP sync status
  const { rows: ntpRows } = await pool.query(`
    SELECT MIN(stratum) AS min_stratum,
           COUNT(*) FILTER (WHERE reachable) AS reachable_count,
           COUNT(*) AS total_count
    FROM ntp_peer_status
    WHERE checked_at > NOW() - INTERVAL '10 minutes'
  `).catch(() => ({ rows: [{}] }));
  const ntp = ntpRows[0] || {};

  // DHCP pool utilization — aggregate across every configured subnet, via
  // the same Kea stat-lease4-get command the DHCP Management page already
  // uses per-subnet (routes/dhcp.js). Kea deliberately never runs on a
  // standby node (its DB is a read-only replica, leases can't be written
  // there), so a standby always reports dhcp_kea_reachable=0 — expected,
  // not an error; poll this metric from the primary/VIP, same as the DNS
  // throughput metrics above.
  // Capped well below kea.js's own 10s client timeout: on a node where the
  // control endpoint drops packets instead of refusing (standby, Kea not
  // installed), the full 10s would otherwise be burned on EVERY /metrics
  // call — slower than the wallboard sampler's per-peer budget and dominant
  // in every Zabbix poll. A healthy local Kea answers in milliseconds.
  let dhcpTotal = 0, dhcpUsed = 0, dhcpReachable = 0;
  try {
    const stats = await Promise.race([
      kea.getStats(),
      new Promise((resolve, reject) => {
        setTimeout(() => reject(new Error('kea probe timeout')), 2500).unref();
      }),
    ]);
    for (const row of stats) {
      dhcpTotal += row['total-addresses'] || 0;
      dhcpUsed  += (row['assigned-addresses'] || 0) + (row['declined-addresses'] || 0);
    }
    dhcpReachable = 1;
  } catch { /* Kea offline or this is a standby node — leave zeros */ }
  const { rows: subnetRows } = await pool.query(
    `SELECT COUNT(*) AS total FROM dhcp_subnets`
  ).catch(() => ({ rows: [{}] }));

  // RADIUS — auth throughput from the (replicated, cluster-wide) auth log,
  // plus live session/device/NAS counts. Same values from every node.
  const { rows: radiusRows } = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM radius_auth_log
        WHERE logged_at > NOW() - INTERVAL '5 minutes' AND result = 'accepted') AS accepts_5m,
      (SELECT COUNT(*) FROM radius_auth_log
        WHERE logged_at > NOW() - INTERVAL '5 minutes' AND result = 'rejected') AS rejects_5m,
      (SELECT COUNT(*) FROM radius_sessions WHERE is_active)                    AS sessions_active,
      (SELECT COUNT(*) FROM radius_devices WHERE status = 'pending')            AS devices_pending,
      (SELECT COUNT(*) FROM radius_devices WHERE status = 'approved')           AS devices_approved,
      (SELECT COUNT(*) FROM radius_devices WHERE status = 'blocked')            AS devices_blocked,
      (SELECT COUNT(*) FROM radius_nas WHERE is_active)                         AS nas_active
  `).catch(() => ({ rows: [{}] }));
  const radius = radiusRows[0] || {};

  // Web/EAP certificate expiry (ACME cert from tls_config — the EAP cert is
  // this same cert when ACME is enabled, else a host-local self-signed one
  // that only the Zabbix agent's classguard.eap.cert.days item can see).
  const { rows: tlsRows } = await pool.query(
    `SELECT enabled, cert_expires_at FROM tls_config LIMIT 1`
  ).catch(() => ({ rows: [] }));
  const tls = tlsRows[0] || {};
  const certDays = tls.cert_expires_at
    ? parseFloat(((new Date(tls.cert_expires_at) - Date.now()) / 86_400_000).toFixed(1))
    : null;

  // Node count (HA)
  const { rows: nodeRows } = await pool.query(`
    SELECT COUNT(*) AS total,
           COUNT(*) FILTER (WHERE last_seen > NOW() - INTERVAL '60 seconds') AS online
    FROM nodes
  `).catch(() => ({ rows: [{}] }));
  const nodes = nodeRows[0] || {};

  // This node's own VRRP role — distinct from the cluster-wide totals above.
  // Lets Zabbix poll each node's real IP (not just the VIP) and alert on a
  // role flip (failover happened) or two nodes both reporting MASTER
  // (split-brain), instead of only seeing "service is up" via the VIP.
  const nodeId = process.env.NODE_ID || os.hostname();
  const { rows: selfRows } = await pool.query(
    `SELECT ha_role, vrrp_state, failover_priority, db_lag_bytes FROM nodes WHERE node_id = $1`,
    [nodeId]
  ).catch(() => ({ rows: [] }));
  const self = selfRows[0] || null;
  // No row at all means this is a standalone, non-HA install — trivially
  // "master" since there's no failover peer to lose that status to.
  const vrrpState = self ? (self.vrrp_state || null) : null;

  return {
    // Identity
    node_id:   nodeId,
    timestamp: new Date().toISOString(),
    uptime_seconds: Math.round(uptimeSec),
    app_version: config.version,

    // DNS throughput
    dns_queries_per_second:  parseFloat((q60 / 60).toFixed(2)),
    dns_queries_last_60s:    q60,
    dns_blocked_last_60s:    b60,
    dns_block_rate_pct:      q60 > 0 ? parseFloat(((b60 / q60) * 100).toFixed(2)) : 0,
    dns_queries_24h:         q24h,
    dns_blocked_24h:         b24h,
    dns_log_stream_backlog:  streamLen,

    // Active sessions
    active_students:         activeStudents,

    // Node.js process
    nodejs_heap_used_mb:     parseFloat((memUsage.heapUsed / 1024 / 1024).toFixed(2)),
    nodejs_heap_total_mb:    parseFloat((memUsage.heapTotal / 1024 / 1024).toFixed(2)),
    nodejs_rss_mb:           parseFloat((memUsage.rss / 1024 / 1024).toFixed(2)),

    // OS / system
    os_load_avg_1m:          parseFloat(loadAvg[0].toFixed(2)),
    os_load_avg_5m:          parseFloat(loadAvg[1].toFixed(2)),
    os_load_avg_15m:         parseFloat(loadAvg[2].toFixed(2)),
    os_mem_free_mb:          Math.round(freemem / 1024 / 1024),
    os_mem_total_mb:         Math.round(totalmem / 1024 / 1024),
    os_mem_used_pct:         parseFloat((((totalmem - freemem) / totalmem) * 100).toFixed(2)),
    os_cpu_count:            os.cpus().length,
    os_cpu_load_pct:         resources.cpu_load_pct,
    os_disk_total_gb:        resources.disk_total_gb,
    os_disk_used_pct:        resources.disk_used_pct,

    // PostgreSQL
    pg_connections_total:    parseInt(pg.total_connections, 10)  || 0,
    pg_connections_active:   parseInt(pg.active_connections, 10) || 0,
    pg_connections_idle:     parseInt(pg.idle_connections, 10)   || 0,

    // Storage growth — watch data volume, not just disk %. dns_logs_oldest_age_days
    // should stay at or below dns_log_retention_days once retention runs; a value
    // climbing past it means the retention job isn't pruning.
    db_size_bytes:            parseInt(storage.db_bytes, 10)        || 0,
    dns_logs_bytes:           parseInt(storage.dns_logs_bytes, 10)  || 0,
    dns_logs_oldest_age_days: storage.dns_logs_oldest_days != null ? parseInt(storage.dns_logs_oldest_days, 10) : null,

    // DHCP pool utilization (aggregate across every configured subnet)
    dhcp_kea_reachable:      dhcpReachable,
    dhcp_subnets_configured: parseInt(subnetRows[0]?.total, 10) || 0,
    dhcp_pool_total_addresses: dhcpTotal,
    dhcp_pool_used_addresses:  dhcpUsed,
    dhcp_pool_free_addresses:  Math.max(0, dhcpTotal - dhcpUsed),
    dhcp_pool_utilization_pct: dhcpTotal > 0 ? parseFloat(((dhcpUsed / dhcpTotal) * 100).toFixed(2)) : 0,

    // RADIUS / NAC — auth log is replicated, so every node reports the
    // same cluster-wide numbers; alert on these from one host (VIP) only.
    radius_auth_accepts_5m:  parseInt(radius.accepts_5m, 10)      || 0,
    radius_auth_rejects_5m:  parseInt(radius.rejects_5m, 10)      || 0,
    radius_sessions_active:  parseInt(radius.sessions_active, 10) || 0,
    radius_devices_pending:  parseInt(radius.devices_pending, 10) || 0,
    radius_devices_approved: parseInt(radius.devices_approved, 10)|| 0,
    radius_devices_blocked:  parseInt(radius.devices_blocked, 10) || 0,
    radius_nas_active:       parseInt(radius.nas_active, 10)      || 0,

    // TLS certificate (ACME web cert; also the EAP cert when ACME is on)
    tls_cert_enabled:        tls.enabled ? 1 : 0,
    tls_cert_days_remaining: certDays,

    // NTP
    ntp_min_stratum:         ntp.min_stratum ? parseInt(ntp.min_stratum, 10) : null,
    ntp_reachable_servers:   parseInt(ntp.reachable_count, 10) || 0,
    ntp_total_servers:       parseInt(ntp.total_count, 10)     || 0,
    ntp_synced:              (parseInt(ntp.reachable_count, 10) || 0) > 0 ? 1 : 0,

    // HA cluster — totals across the whole cluster
    ha_nodes_total:          parseInt(nodes.total, 10)  || 1,
    ha_nodes_online:         parseInt(nodes.online, 10) || 1,

    // HA cluster — THIS node's own VRRP role. Poll this per-node (not just
    // via the VIP) to detect a failover or split-brain, not just "is the
    // service up". Standalone (non-HA) installs report ha_configured=false
    // and is_vrrp_master=1 (trivially the only node).
    ha_configured:           self ? 1 : 0,
    ha_role:                 self?.ha_role || null,
    failover_priority:       self?.failover_priority ?? null,
    vrrp_state:              vrrpState,
    is_vrrp_master:          self ? (vrrpState === 'MASTER' ? 1 : 0) : 1,
    // Streaming replication lag as reported by this node's last heartbeat —
    // null on the primary (nothing to lag behind) and on standalone installs.
    db_replication_lag_bytes: self?.db_lag_bytes ?? null,
  };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

// GET /metrics  — main JSON metrics blob
router.get('/', metricsLimiter, metricsAuth, async (req, res) => {
  try {
    const metrics = await collectMetrics();
    res.json(metrics);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /metrics/system — totals for the whole system, for the Zabbix template
// "ClassGuard system by HTTP". Counts only, no names or browsing history.
router.get('/system', metricsLimiter, zabbixStatus.watch, metricsAuth, async (req, res) => {
  try {
    const [totals, copy] = await Promise.all([systemMetrics.collect(), zabbixHosts.isCopy(req.ip, req.get('x-zabbix-host'))]);
    res.json(zabbixHosts.answer(totals, copy, Object.keys(systemMetrics.LISTS)));
  } catch (err) {
    console.error('[metrics] system:', err.message);
    res.status(500).json({ error: 'Could not collect the totals' });
  }
});

// ---------------------------------------------------------------------------
// Wallboard endpoints — serve two callers: the logged-in UI (JWT) and the
// kiosk TV (metrics token in the query string, so a wall display needs no
// login session). The metrics credential is always validated first; only
// when it does not check out does the request fall through to the normal
// JWT middleware, which enforces its own 401 — so which path runs is
// decided by a validation result, never by the mere presence of a header.
// ---------------------------------------------------------------------------
const wallboardAccess = requirePermission('ha_monitoring.view', 'system_health.view', 'dashboard.view');
async function metricsOrUserAuth(req, res, next) {
  try {
    if (await hasValidMetricsCredential(req)) return next();
  } catch {
    return res.status(500).json({ error: 'Auth check failed' });
  }
  return authenticate(req, res, () => wallboardAccess(req, res, next));
}

// GET /metrics/cluster — live snapshot of every cluster member (local node
// in-process, peers over HTTP; unreachable peers appear with reachable:false).
router.get('/cluster', metricsLimiter, metricsOrUserAuth, async (req, res) => {
  try {
    res.json({ nodes: await metricsHistory.clusterSnapshot() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /metrics/history?minutes=180 — per-node time series of the sampled
// wallboard keys (see services/metricsHistory.js HISTORY_KEYS), 48h max.
router.get('/history', metricsLimiter, metricsOrUserAuth, async (req, res) => {
  const minutes = Math.min(Math.max(parseInt(req.query.minutes, 10) || 180, 5), 2880);
  try {
    res.json({ minutes, nodes: await metricsHistory.getHistory(minutes) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /metrics/zabbix-sync — localhost-only, no auth (same trust boundary as
// /radius/freeradius-sync: the API port is published on host loopback only,
// so anything that can reach it is already on the host). Polled every minute
// by infrastructure/zabbix/sync-zabbix-agent.sh, which installs and points
// zabbix-agent2 at the configured server. Enabled solely by the
// zabbix_server_address setting (replicated cluster-wide), so every node —
// including a fresh install or a new HA peer — converges without anyone
// running an installer by hand. Hostname is this node's node_id, matching
// what /metrics reports and what the agent2 template README says to name
// the Zabbix host.
router.get('/zabbix-sync', localOnly, metricsLimiter, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT value FROM settings WHERE key = 'zabbix_server_address'`
    );
    const server = (rows[0]?.value || '').trim();
    if (!isServerList(server)) return res.json({ enabled: false });
    res.json({
      enabled: true,
      server,
      hostname: process.env.NODE_ID || os.hostname(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
// The wallboard sampler (services/metricsHistory.js) reuses the collector
// rather than duplicating the queries.
module.exports.collectMetrics = collectMetrics;
