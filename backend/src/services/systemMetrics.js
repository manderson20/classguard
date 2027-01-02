// Totals for the whole ClassGuard system, for outside monitoring (Zabbix).
//
// GET /metrics/system returns what collect() builds, and the Zabbix template
// (services/zabbixSystemTemplate.js) is built from the same SECTIONS and LISTS
// below, so the two can't drift apart. Adding a metric means adding it here and
// running `npm run zabbix-template`; test/systemMetrics.test.js fails until
// that is done, and also when a new permission area is neither covered by a
// section nor listed in NOT_MONITORED.
//
// This leaves the ClassGuard server, so it holds counts, ages and on/off
// values only: never a person, a device name, or a website someone visited.
const axios  = require('axios');
const { query } = require('../db');
const config = require('../config');
const kea    = require('./kea');
const dhcpPair = require('./dhcpPair');
const vipStatus = require('./vipStatus');
const { linksNotEncrypted } = require('./clusterLink');
const replaced = require('./replaced');
const { getNodes } = require('./keepalived');
const { currentState } = require('./dryRun');
const scheduledBackup = require('./scheduledBackup');
const sftpBackup = require('./sftpBackup');
const storedSecrets = require('./storedSecrets');
const restorePoints = require('./restorePoints');
const { KEYS: CONFIG_KEYS, configured } = require('./integrationConfig');
const radiusLdap = require('./radiusLdap');
const screenshotCopies = require('./screenshotCopies');
const deviceProtection = require('./deviceProtection');
const usage = require('./usage');
const historyRetention = require('./historyRetention');
const changeLog = require('./changeLog');
const { WAITING } = require('./concernFollowUp');

const FAST_MS = 30_000;       // Zabbix asks once a minute
const SLOW_MS = 10 * 60_000;  // totals that read a lot of rows
const HOUR    = 3600;
const PAGE    = { warning: 'WARNING', average: 'AVERAGE', high: 'HIGH', info: 'INFO' };

const one = async (sql, params) => (await query(sql, params)).rows[0] || {};
const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 10000) / 100 : 0);
const ageSeconds = (at) => (at ? Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 1000)) : null);
const flag = (value) => (value ? 1 : 0);
const daysLeft = (date) => (date ? Math.round((new Date(date) - Date.now()) / 8_640_000) / 10 : null);

// Kea's own client waits 10 seconds, too long here.
function within(ms, promise) {
  let timer;
  const late = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('timed out')), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// Each metric: name shown in Zabbix, units, float for decimals, and an optional
// trigger. In a trigger, {item} stands for the item.
// `areas` are the permission areas (permissionCatalog.js) a section covers.
const SECTIONS = [
  {
    id: 'dns', name: 'DNS filtering', areas: ['dns_logs', 'dashboard'],
    metrics: {
      dns_queries_5m:         { name: 'DNS queries, last 5 minutes' },
      dns_blocked_5m:         { name: 'DNS queries blocked, last 5 minutes' },
      dns_would_block_5m:     { name: 'DNS queries recorded but not blocked, last 5 minutes', description: 'What would have been blocked without Passive Mode.' },
      dns_block_rate_pct:     { name: 'DNS block rate, last 5 minutes', units: '%', float: true },
      dns_cache_hit_pct:      { name: 'DNS cache hit rate, last 5 minutes', units: '%', float: true },
      dns_engine_up: {
        name: 'DNS filter running', states: ['Stopped', 'Running'], description: 'On the server that answered.',
        trigger: { expression: 'max({item},3m)=0', name: 'DNS filter is not running', priority: PAGE.high },
      },
      dns_policies_ok: {
        name: 'DNS filter gets its policies', states: ['No', 'Yes'], description: "On the server that answered. Without them, sites that only a policy blocks may open in DNS. Downloaded lists still block.",
        trigger: { expression: 'max({item},3m)=0', name: "DNS filter can't get its policies", priority: PAGE.high },
      },
    },
    async collect() {
      const [d, engine] = await Promise.all([
        one(`SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE action = 'blocked')::int AS blocked,
                    COUNT(*) FILTER (WHERE action = 'dry_run_blocked')::int AS would_block,
                    COUNT(*) FILTER (WHERE cache_hit)::int AS hits,
                    COUNT(cache_hit)::int AS cacheable
             FROM dns_logs WHERE queried_at > NOW() - INTERVAL '5 minutes'`),
        axios.get('http://dns:3053/health', { timeout: 3000 }).then(r => r.data, () => null),
      ]);
      return {
        dns_queries_5m: d.total, dns_blocked_5m: d.blocked, dns_would_block_5m: d.would_block,
        dns_block_rate_pct: pct(d.blocked, d.total), dns_cache_hit_pct: pct(d.hits, d.cacheable),
        dns_engine_up: flag(engine?.status === 'ok'),
        // null while the filter itself is down, which has its own alarm
        dns_policies_ok: engine?.policies ? flag(engine.policies.ok) : null,
      };
    },
  },
  {
    id: 'dns_day', name: 'DNS filtering, last day', areas: [], slow: true,
    metrics: {
      dns_queries_24h:       { name: 'DNS queries, last 24 hours' },
      dns_blocked_24h:       { name: 'DNS queries blocked, last 24 hours' },
      dns_would_block_24h:   { name: 'DNS queries recorded but not blocked, last 24 hours' },
      dns_blocked_sites_24h: { name: 'Different sites blocked, last 24 hours' },
      dns_would_block_sites_24h: { name: 'Different sites recorded but not blocked, last 24 hours', description: 'What would have been blocked without Passive Mode.' },
    },
    async collect() {
      const [d, sites] = await Promise.all([
        one(`SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE action = 'blocked')::int AS blocked,
                    COUNT(*) FILTER (WHERE action = 'dry_run_blocked')::int AS would_block
             FROM dns_logs WHERE queried_at > NOW() - INTERVAL '24 hours'`),
        one(`SELECT COUNT(DISTINCT domain) FILTER (WHERE action = 'blocked')::int AS blocked,
                    COUNT(DISTINCT domain) FILTER (WHERE action = 'dry_run_blocked')::int AS would_block
             FROM dns_logs WHERE action IN ('blocked', 'dry_run_blocked') AND queried_at > NOW() - INTERVAL '24 hours'`),
      ]);
      return { dns_queries_24h: d.total, dns_blocked_24h: d.blocked, dns_would_block_24h: d.would_block, dns_blocked_sites_24h: sites.blocked, dns_would_block_sites_24h: sites.would_block };
    },
  },
  {
    id: 'rules', name: 'Filter rules', areas: ['policies', 'policy_inheritance', 'blocklists', 'categories', 'dry_run', 'passive_results', 'unblock_requests', 'site_reviews'],
    metrics: {
      policies_total:           { name: 'Policies' },
      blocklists_active:        { name: 'Blocklists in use' },
      blocklist_sites:          { name: 'Sites on blocklists', description: 'Only the lists on the Blocklists page. Added up, so a site on two lists counts twice.' },
      category_sites:           { name: 'Sites on category lists', description: 'The lists under Content Categories, Sources. Policies choose which categories are blocked. Added up, so a site on two lists counts twice.' },
      block_rules_total:        { name: 'Sites blocked by hand in policies' },
      unblock_requests_pending: { name: 'Unblock requests waiting' },
      site_reviews_waiting:     { name: 'Sites waiting in Site Review' },
      sites_auto_blocked:       { name: 'Sites blocked automatically by Site Review' },
      policy_inheritance_on: { name: 'Policy Inheritance', states: ['Off', 'On'], description: 'Each policy adds to the ones above it. While off, only the closest policy counts.' },
      // No alert: a school can run it for months on purpose.
      passive_mode_on: { name: 'Passive Mode', states: ['Off', 'On'], description: 'Policies block nothing while it is on.' },
      // A Zabbix tile reads one item, so this holds both. Zabbix's whole
      // numbers can't be negative, so it is a decimal one. Set in collect() below.
      passive_mode_would_block: { name: 'Passive Mode: DNS queries that would have been blocked, last 24 hours', float: true, description: '-1 while Passive Mode is off.' },
    },
    async collect() {
      const [r, state] = await Promise.all([
        one(`SELECT (SELECT COUNT(*) FROM policies)::int AS policies_total,
                    (SELECT COUNT(*) FROM blocklist_sources WHERE is_active)::int AS blocklists_active,
                    (SELECT COALESCE(SUM(domain_count), 0) FROM blocklist_sources WHERE is_active)::int AS blocklist_sites,
                    (SELECT COALESCE(SUM(domain_count), 0) FROM category_sources WHERE is_active)::int AS category_sites,
                    (SELECT COUNT(DISTINCT domain) FROM policy_domain_rules WHERE rule_type = 'deny')::int AS block_rules_total,
                    (SELECT COUNT(*) FROM unblock_requests WHERE status = 'pending')::int AS unblock_requests_pending,
                    (SELECT COUNT(*) FROM site_reviews WHERE status = 'review')::int AS site_reviews_waiting,
                    (SELECT COUNT(*) FROM site_reviews WHERE status = 'blocked' AND decided_by IS NULL)::int AS sites_auto_blocked,
                    (EXISTS (SELECT 1 FROM settings WHERE key = 'policy_inheritance' AND value = 'on'))::int AS policy_inheritance_on`),
        currentState(),
      ]);
      return { ...r, passive_mode_on: flag(state) };
    },
  },
  {
    id: 'activity', name: 'Students and lessons',
    areas: ['browser_history', 'users', 'classes', 'safety_alerts', 'concern_detection', 'screenshots', 'ai_chats', 'ai_chats_staff', 'penalty_box', 'penalty_box_requests', 'lockdown_tests', 'my_classes'],
    metrics: {
      students_active_15m:   { name: 'Students browsing, last 15 minutes' },
      pages_visited_5m:      { name: 'Pages opened in Chrome, last 5 minutes' },
      pages_blocked_5m:      { name: 'Pages blocked in Chrome, last 5 minutes' },
      student_accounts:      { name: 'Active student accounts' },
      lessons_active:        { name: 'Lessons running' },
      lockdown_tests_active: { name: 'Students in a lockdown test' },
      penalty_box_active:    { name: 'Students in the Penalty Box' },
      penalty_box_requests_waiting: { name: 'Penalty Box requests waiting' },
      safety_alerts_new:     { name: 'Safety alerts not reviewed yet' },
      concerns_unanswered: {
        name: 'Urgent self-harm alerts nobody started on for an hour',
        trigger: { expression: 'last({item})>0', name: 'Nobody has started on an urgent self-harm alert', priority: PAGE.high },
      },
      concern_detection_on:  { name: 'Self-Harm Detection', states: ['Off', 'On'] },
      ai_chats_flagged_new:  { name: 'Flagged AI chats not reviewed yet' },
      filter_bypass_open:    { name: 'Possible filter bypasses open' },
    },
    async collect() {
      const [b, r] = await Promise.all([
        one(`SELECT COUNT(DISTINCT user_id)::int AS students_active_15m,
                    COUNT(*) FILTER (WHERE visited_at > NOW() - INTERVAL '5 minutes')::int AS pages_visited_5m,
                    COUNT(*) FILTER (WHERE visited_at > NOW() - INTERVAL '5 minutes' AND action = 'blocked')::int AS pages_blocked_5m
             FROM browser_history WHERE visited_at > NOW() - INTERVAL '15 minutes'`),
        one(`SELECT (SELECT COUNT(*) FROM users WHERE role = 'student' AND is_active)::int AS student_accounts,
                    (SELECT COUNT(*) FROM lesson_sessions WHERE is_active)::int AS lessons_active,
                    (SELECT COUNT(*) FROM lockdown_sessions WHERE status = 'active')::int AS lockdown_tests_active,
                    (SELECT COUNT(*) FROM penalty_box WHERE released_at IS NULL AND (expires_at IS NULL OR expires_at > NOW()))::int AS penalty_box_active,
                    (SELECT COUNT(*) FROM penalty_box_requests WHERE status = 'pending')::int AS penalty_box_requests_waiting,
                    (SELECT COUNT(*) FROM screenshots WHERE status = 'new' AND risk_score IS NOT NULL)::int AS safety_alerts_new,
                    (SELECT COUNT(*) FROM screenshots WHERE ${WAITING} AND alerted_at < NOW() - INTERVAL '1 hour')::int AS concerns_unanswered,
                    (EXISTS (SELECT 1 FROM settings WHERE key = 'concern_check' AND value = 'true'))::int AS concern_detection_on,
                    (SELECT COUNT(*) FROM ai_conversations WHERE level IS NOT NULL AND status = 'new')::int AS ai_chats_flagged_new,
                    (SELECT COUNT(*) FROM filter_bypass_alerts WHERE status = 'open')::int AS filter_bypass_open`),
      ]);
      return { ...b, ...r };
    },
  },
  {
    id: 'usage', name: 'ClassGuard use by staff', areas: ['staff_analytics', 'change_log'], slow: true,
    metrics: {
      usage_staff_accounts: { name: 'Staff accounts' },
      usage_staff_24h:      { name: 'Staff who used ClassGuard, last 24 hours' },
      usage_staff_7d:       { name: 'Staff who used ClassGuard, last 7 days' },
      usage_staff_30d:      { name: 'Staff who used ClassGuard, last 30 days' },
      ...Object.fromEntries(usage.FEATURES.map(f => [`usage_${f.key}_24h`, { name: `${f.metric}, last 24 hours` }])),
      usage_changes_24h:    { name: 'Changes made by staff, last 24 hours', description: 'Settings, policies and everything else under ClassGuard Usage > Changes.' },
    },
    collect: async () => ({ ...await usage.totals(), usage_changes_24h: await changeLog.count24h() }),
  },
  {
    id: 'dhcp', name: 'DHCP', areas: ['dhcp'],
    metrics: {
      dhcp_subnets:        { name: 'DHCP subnets in use' },
      dhcp_reservations:   { name: 'DHCP reservations' },
      dhcp_up: {
        name: 'DHCP server running', states: ['Stopped', 'Running', 'Not Used'], description: 'On the server that answered. "Not Used" when no DHCP subnets are set up.',
        trigger: { expression: 'max({item},5m)=0', name: 'DHCP server is not answering', priority: PAGE.high },
      },
      dhcp_pair: {
        name: 'Second DHCP server ready', states: ['Not Ready', 'Ready', 'Not Used'], description: 'Whether another server can take over DHCP. "Not Used" with one server, or when no DHCP subnets are set up.',
        trigger: { expression: 'max({item},30m)=0', name: 'No second DHCP server is ready to take over', priority: PAGE.average },
      },
      dhcp_leases_active:  { name: 'DHCP leases in use' },
      dhcp_addresses:      { name: 'DHCP addresses in all pools' },
      dhcp_addresses_free: { name: 'DHCP addresses free' },
      dhcp_declined:       { name: 'DHCP addresses declined', description: 'Addresses a device refused because something else was already using them.' },
      dhcp_used_pct:       { name: 'DHCP pool use, all subnets', units: '%', float: true },
    },
    async collect() {
      const { rows } = await query(
        `SELECT s.kea_subnet_id AS id, COALESCE(NULLIF(s.label, ''), s.subnet::text) AS name,
                (SELECT COUNT(*) FROM dhcp_reservations r WHERE r.subnet_id = s.id)::int AS reservations
         FROM dhcp_subnets s WHERE s.is_active ORDER BY s.kea_subnet_id`);
      const base = { dhcp_subnets: rows.length, dhcp_reservations: rows.reduce((n, r) => n + r.reservations, 0) };
      if (!rows.length) {
        return { ...base, lists: { dhcp: [] }, dhcp_up: 2, dhcp_pair: 2, dhcp_leases_active: 0, dhcp_addresses: 0, dhcp_addresses_free: 0, dhcp_declined: 0, dhcp_used_pct: 0 };
      }

      const pair = await dhcpPair.members();
      const pairStatus = pair && dhcpPair.readStatus(await within(2500, kea.getStatus()).catch(() => null), pair, config.node.id);
      base.dhcp_pair = !pair ? 2 : pairStatus?.state === 'ready' ? 1 : 0;

      const stats = await within(2500, kea.getStats()).catch(() => null);
      if (!stats) return { ...base, dhcp_up: 0 };
      const byId  = new Map(stats.map(s => [Number(s['subnet-id']), s]));
      // Running but with none of the subnets, it gives out no addresses.
      if (!rows.some(r => byId.has(r.id))) return { ...base, dhcp_up: 0 };
      const lists = rows.filter(r => byId.has(r.id)).map(r => {
        const s = byId.get(r.id);
        const total = s['total-addresses'] || 0, leases = s['assigned-addresses'] || 0, declined = s['declined-addresses'] || 0;
        return { id: String(r.id), name: r.name, total, leases, declined, free: Math.max(0, total - leases - declined), used_pct: pct(leases + declined, total) };
      });
      const sum = (key) => lists.reduce((n, s) => n + s[key], 0);
      return {
        ...base, dhcp_up: 1, lists: { dhcp: lists },
        dhcp_leases_active: sum('leases'), dhcp_addresses: sum('total'), dhcp_addresses_free: sum('free'),
        dhcp_declined: sum('declined'), dhcp_used_pct: pct(sum('leases') + sum('declined'), sum('total')),
      };
    },
  },
  {
    id: 'network', name: 'Wi-Fi sign-in and network', areas: ['radius', 'network', 'ipam', 'vpn_config', 'ntp_monitoring', 'internet_monitoring'],
    metrics: {
      radius_accepts_5m: { name: 'RADIUS sign-ins accepted, last 5 minutes' },
      radius_rejects_5m: {
        name: 'RADIUS sign-ins rejected, last 5 minutes',
        trigger: { expression: 'min({item},15m)>{$CLASSGUARD.RADIUS.REJECTS}', name: 'Many RADIUS sign-ins rejected for 15 minutes', priority: PAGE.average },
      },
      radius_sessions:        { name: 'RADIUS sessions open' },
      radius_devices_pending: { name: 'RADIUS devices waiting for approval' },
      radius_nas:             { name: 'Access points and switches using RADIUS' },
      ldap_certificate_days_left: {
        name: 'Google Secure LDAP certificate days left', float: true,
        description: 'Nobody can sign in to Wi-Fi with a Google account after it expires.',
        trigger: { expression: 'last({item})<{$CLASSGUARD.LDAP.CERT.DAYS}', name: 'Google Secure LDAP certificate expires in under {$CLASSGUARD.LDAP.CERT.DAYS} days', priority: PAGE.high },
      },
      network_clients_online: { name: 'Devices online on the network controllers' },
      ip_addresses_tracked:   { name: 'IP addresses tracked' },
      vpn_clients_connected:  { name: 'VPN clients connected' },
      ntp_servers_reachable: {
        name: 'Time servers reachable', description: 'Not reported when no time server was checked recently.',
        trigger: { expression: 'max({item},15m)=0', name: 'No time server can be reached', priority: PAGE.warning },
      },
      internet_up: {
        name: 'Internet connection working', states: ['Down', 'Working'], description: 'Checked every 2 minutes. Not reported while the checks are not running.',
        trigger: { expression: 'max({item},7m)=0', name: 'Internet connection is down', priority: PAGE.high },
      },
      internet_dns_up: {
        name: 'Upstream DNS working', states: ['Down', 'Working'], description: 'The DNS servers ClassGuard asks. Checked every 2 minutes.',
        trigger: { expression: 'max({item},7m)=0', name: 'Upstream DNS is not answering', priority: PAGE.high },
      },
      internet_latency_ms: { name: 'Internet response time (ms)' },
    },
    async collect() {
      const [r, ntp, net, ldapCert] = await Promise.all([
        one(`SELECT (SELECT COUNT(*) FROM radius_auth_log WHERE logged_at > NOW() - INTERVAL '5 minutes' AND result = 'accepted')::int AS radius_accepts_5m,
                    (SELECT COUNT(*) FROM radius_auth_log WHERE logged_at > NOW() - INTERVAL '5 minutes' AND result = 'rejected')::int AS radius_rejects_5m,
                    (SELECT COUNT(*) FROM radius_sessions WHERE is_active)::int AS radius_sessions,
                    (SELECT COUNT(*) FROM radius_devices WHERE status = 'pending')::int AS radius_devices_pending,
                    (SELECT COUNT(*) FROM radius_nas WHERE is_active)::int AS radius_nas,
                    (SELECT COUNT(*) FROM network_clients WHERE status = 'online' AND synced_at > NOW() - INTERVAL '40 minutes')::int AS network_clients_online,
                    (SELECT COUNT(*) FROM ip_addresses)::int AS ip_addresses_tracked,
                    (SELECT COUNT(*) FROM vpn_clients WHERE disconnected_at IS NULL)::int AS vpn_clients_connected`),
        one(`SELECT COUNT(*)::int AS checked, COUNT(*) FILTER (WHERE reachable)::int AS reachable
             FROM ntp_peer_status WHERE checked_at > NOW() - INTERVAL '10 minutes'`),
        one(`SELECT ip_ok, dns_ok, ip_latency_ms FROM internet_health_checks
             WHERE checked_at > NOW() - INTERVAL '10 minutes' ORDER BY checked_at DESC LIMIT 1`),
        radiusLdap.certExpiry(),
      ]);
      return {
        ...r,
        ldap_certificate_days_left: daysLeft(ldapCert),
        ntp_servers_reachable: ntp.checked ? ntp.reachable : null,
        internet_up:         net.ip_ok == null ? null : flag(net.ip_ok),
        internet_dns_up:     net.dns_ok == null ? null : flag(net.dns_ok),
        internet_latency_ms: net.ip_latency_ms ?? null,
      };
    },
  },
  {
    id: 'student_cards', name: 'Student cards', areas: ['student_cards'],
    metrics: {
      student_cards:          { name: 'Student cards that work' },
      card_sign_ins_1h:       { name: 'Sign-ins with a student card, last hour' },
      card_sign_ins_24h:      { name: 'Sign-ins with a student card, last 24 hours' },
      card_old_tries_1h: {
        name: 'Tries with an old or replaced student card, last hour', description: 'Who it was is in ClassGuard, under Policies & Safety > Student Cards.',
        trigger: { expression: 'last({item})>{$CLASSGUARD.OLD.CARDS}', name: 'Many tries with old or replaced student cards', priority: PAGE.warning },
      },
      card_old_tries_24h:     { name: 'Tries with an old or replaced student card, last 24 hours' },
    },
    collect: () => one(
      `SELECT (SELECT COUNT(*) FROM student_cards WHERE replaced_at IS NULL AND ends_on >= CURRENT_DATE)::int AS student_cards,
              COUNT(*) FILTER (WHERE result = 'ok' AND at > NOW() - INTERVAL '1 hour')::int AS card_sign_ins_1h,
              COUNT(*) FILTER (WHERE result = 'ok')::int AS card_sign_ins_24h,
              COUNT(*) FILTER (WHERE result IN ('replaced', 'ended') AND at > NOW() - INTERVAL '1 hour')::int AS card_old_tries_1h,
              COUNT(*) FILTER (WHERE result IN ('replaced', 'ended'))::int AS card_old_tries_24h
       FROM lesson_sign_in_log WHERE method = 'card' AND at > NOW() - INTERVAL '24 hours'`),
  },
  {
    id: 'devices', name: 'Devices', areas: ['device_fleet', 'device_protection', 'mac_app', 'mac_location', 'pc_app'],
    metrics: {
      chromebooks_total:   { name: 'Chromebooks' },
      mosyle_devices:      { name: 'Apple devices in Mosyle' },
      mac_app_installed:   { name: 'Macs with the ClassGuard app' },
      mac_app_seen_24h:    { name: 'Macs with the ClassGuard app seen in the last 24 hours' },
      pc_app_installed:    { name: 'Windows and Linux PCs with the ClassGuard app' },
      pc_app_seen_24h:     { name: 'Windows and Linux PCs with the ClassGuard app seen in the last 24 hours' },
      pc_app_problems:     { name: 'Windows and Linux PCs where the ClassGuard app can\'t work', description: 'Seen in the last 24 hours. The reason is under Device Fleet > Windows & Linux App.' },
      macs_lost:           { name: 'Macs marked lost' },
      // No alert: until the switch from another filter, devices without it are expected.
      chromebooks_unprotected: { name: 'Student Chromebooks in use with a ClassGuard problem' },
      macs_unprotected:        { name: 'Student Macs in use with a ClassGuard problem' },
    },
    collect: async () => ({ ...await deviceProtection.counts(), ...await one(
      `SELECT (SELECT COUNT(*) FROM integration_devices WHERE source = 'google_admin')::int AS chromebooks_total,
              (SELECT COUNT(*) FROM integration_devices WHERE source = 'mosyle')::int AS mosyle_devices,
              (SELECT COUNT(*) FROM mac_app_devices WHERE system = 'mac')::int AS mac_app_installed,
              (SELECT COUNT(*) FROM mac_app_devices WHERE system = 'mac' AND last_seen_at > NOW() - INTERVAL '24 hours')::int AS mac_app_seen_24h,
              (SELECT COUNT(*) FROM mac_app_devices WHERE system <> 'mac')::int AS pc_app_installed,
              (SELECT COUNT(*) FROM mac_app_devices WHERE system <> 'mac' AND last_seen_at > NOW() - INTERVAL '24 hours')::int AS pc_app_seen_24h,
              (SELECT COUNT(*) FROM mac_app_devices WHERE system <> 'mac' AND problem IS NOT NULL AND last_seen_at > NOW() - INTERVAL '24 hours')::int AS pc_app_problems,
              (SELECT COUNT(*) FROM mac_lost_reports WHERE found_at IS NULL)::int AS macs_lost`) }),
  },
  {
    id: 'cluster', name: 'Servers', areas: ['ha_monitoring', 'system_health'],
    metrics: {
      servers_total:  { name: 'Servers' },
      servers_online: { name: 'Servers online' },
      // A Zabbix tile reads one item, so this holds both: 2008 is 2 of 8 offline.
      servers_status: { name: 'Servers offline and in total', description: 'Servers offline times 1000, plus all servers. 2008 means 2 of 8 are offline.' },
      server_versions: {
        name: 'ClassGuard versions in use',
        trigger: { expression: 'min({item},1h)>1', name: 'Servers run different ClassGuard versions', priority: PAGE.warning },
      },
      shared_address_holders: {
        name: 'Servers holding the shared address',
        description: 'Should be 1. Only reported when a shared address is set up and every server answered.',
        trigger: { expression: 'max({item},3m)=0 or min({item},3m)>1', name: 'The shared address is held by no server, or by more than one', priority: PAGE.high },
      },
      server_links_not_encrypted: {
        name: 'Server connections not encrypted',
        description: 'Servers that are on, but without a verified encrypted connection to this one. Brief during an update.',
        trigger: { expression: 'min({item},30m)>0', name: 'The connection between servers is not encrypted', priority: PAGE.high },
      },
      server_warnings: {
        name: 'Shared address warnings', description: 'The details are under High Availability in ClassGuard.',
        trigger: { expression: 'min({item},10m)>0', name: 'High Availability shows a warning, so failover may not work', priority: PAGE.warning },
      },
    },
    async collect() {
      const [{ rows }, { rows: samples }, vip, cfgNodes] = await Promise.all([
        query(`SELECT node_id, hostname, version, db_lag_bytes, last_seen FROM nodes WHERE is_active ORDER BY failover_priority DESC NULLS LAST, node_id`),
        query(`SELECT DISTINCT ON (node_id) node_id, metrics FROM node_metrics_history
               WHERE sampled_at > NOW() - INTERVAL '5 minutes' ORDER BY node_id, sampled_at DESC`),
        vipStatus.getClusterVipStatus().catch(() => ({ configured: false, failed: true })),
        getNodes(),
      ]);
      const nodes = rows.length ? rows : [{ node_id: config.node.id, hostname: config.node.id, version: config.version }];
      const sample = new Map(samples.map(s => [s.node_id, s.metrics]));
      const held   = new Map((vip.nodes || []).filter(n => n.status === 'ok').map(n => [n.node_id, n]));
      const servers = nodes.map(n => {
        const m = sample.get(n.node_id) || {};
        const v = held.get(n.node_id);
        // The one answering is online, whatever the database last heard.
        const online = n.node_id === config.node.id || ageSeconds(n.last_seen) < 90;
        // Zabbix keeps showing the last number it got, so a screen needs one that
        // says the server is offline (-1) or sent no numbers (-2).
        const now = (pct) => (!online ? -1 : pct == null ? -2 : Math.round(pct));
        return {
          id: n.node_id, name: n.hostname || n.node_id,
          online:       flag(online),
          active:       vip.configured ? (v ? flag(v.holds) : null) : null,
          cpu_pct:      m.os_cpu_load_pct,
          memory_pct:   m.os_mem_used_pct,
          disk_pct:     m.os_disk_used_pct,
          cpu_now:      now(m.os_cpu_load_pct),
          memory_now:   now(m.os_mem_used_pct),
          disk_now:     now(m.os_disk_used_pct),
          log_backlog:  m.dns_log_stream_backlog,
          security_updates_on: m.os_updates?.on == null ? null : flag(m.os_updates.on),
          security_updates_waiting: m.os_updates?.waiting,
          restart_waiting_days: !m.os_updates ? null : Math.floor((ageSeconds(m.os_updates.restart_since) || 0) / 86400),
          db_lag_bytes: n.db_lag_bytes == null ? null : Number(n.db_lag_bytes),
        };
      });
      const everyoneAnswered = vip.configured && held.size === cfgNodes.length;
      return {
        servers_total:  servers.length,
        servers_online: servers.filter(s => s.online).length,
        servers_status: servers.filter(s => !s.online).length * 1000 + servers.length,
        server_versions: new Set(nodes.map(n => n.version).filter(Boolean)).size,
        shared_address_holders: everyoneAnswered ? vip.holders.length : null,
        server_links_not_encrypted: linksNotEncrypted(),
        server_warnings: vip.failed ? null : (vip.alerts || []).length + flag(replaced.hasConflict()),
        lists: { servers },
      };
    },
  },
  {
    id: 'storage', name: 'Storage', areas: [], slow: true,
    metrics: {
      database_bytes:    { name: 'Database size', units: 'B' },
      dns_logs_bytes:    { name: 'DNS log size', units: 'B' },
      browser_history_bytes: { name: 'Browsing history size', units: 'B' },
      screenshots_bytes: { name: 'Screenshot storage', units: 'B' },
      dns_logs_oldest_age: { name: 'Oldest DNS log entry', units: 's', description: 'To the day. Should stay near the time you chose under Settings > Screen Time & Retention.' },
      history_keep_days: { name: 'Days browsing history is kept', description: '0 is forever.' },
      history_overdue: {
        name: 'Old browsing history not deleted', states: ['No', 'Yes'],
        trigger: { expression: 'last({item})=1', name: 'Browsing history is older than the school chose to keep', priority: PAGE.warning },
      },
    },
    async collect() {
      const r = await one(
        `SELECT pg_database_size(current_database()) AS db, hypertable_size('dns_logs') AS dns, hypertable_size('browser_history') AS pages,
                (SELECT COALESCE(SUM(file_size), 0) FROM screenshots) AS shots`);
      const [oldest, kept, overdue] = await Promise.all([historyRetention.oldestDay(), historyRetention.get(), historyRetention.overdue()]);
      return { database_bytes: Number(r.db), dns_logs_bytes: Number(r.dns), browser_history_bytes: Number(r.pages), screenshots_bytes: Number(r.shots),
        dns_logs_oldest_age: ageSeconds(oldest), history_keep_days: kept.keep_days, history_overdue: flag(overdue) };
    },
  },
  {
    id: 'upkeep', name: 'Backups, updates and security', areas: ['backup_export', 'restore_points', 'security_scan', 'settings', 'reports'],
    metrics: {
      certificate_days_left: {
        name: 'Web certificate days left', float: true,
        trigger: { expression: 'last({item})<{$CLASSGUARD.CERT.DAYS}', name: 'Web certificate expires in under {$CLASSGUARD.CERT.DAYS} days', priority: PAGE.high },
      },
      backup_age: { name: 'Time since the last scheduled backup', units: 's', description: 'Only on the server that makes the backups.' },
      backup_overdue: {
        name: 'Scheduled backup overdue', states: ['No', 'Yes'], description: 'Only when scheduled backups are on.',
        trigger: { expression: 'last({item})=1', name: 'Scheduled backup is overdue', priority: PAGE.high },
      },
      restore_points:    { name: 'Restore points', description: 'Copies for going back after an update. Only on the primary server.' },
      restore_point_age: { name: 'Time since the last restore point', units: 's', description: 'One is made before every update, so a high age is normal.' },
      restore_points_failed_24h: {
        name: 'Backups and restores that failed, last 24 hours', description: 'Restore points made by hand, and going back to one. A failed copy before an update counts as a failed update.',
        trigger: { expression: 'last({item})>0', name: 'Making a restore point or going back to one failed', priority: PAGE.average },
      },
      restore_point_servers_behind: {
        name: 'Servers without the newest restore point', description: 'Every standby server keeps a copy. Counted from two hours after it was made, and only on the primary server.',
        trigger: { expression: 'min({item},15m)>0', name: 'The newest restore point has not been copied to every server', priority: PAGE.warning },
      },
      screenshots_not_copied: {
        name: 'Screenshots and lesson files missing on another server', description: 'Every standby server keeps a copy. Counted after an hour, and only on the primary server.',
        trigger: { expression: 'min({item},15m)>0', name: 'Screenshots or lesson files have not been copied to every server', priority: PAGE.warning },
      },
      screenshots_backup_failed: {
        name: 'Screenshots and lesson files missing from the last backup', states: ['No', 'Yes'], description: 'The reason is under Backup & Restore in ClassGuard.',
        trigger: { expression: 'last({item})=1', name: 'The screenshots and lesson files could not be backed up', priority: PAGE.warning },
      },
      sftp_backup_failed: {
        name: 'Backups not reaching the SFTP server', states: ['No', 'Yes'], description: 'The reason is under Backup & Restore in ClassGuard. It tries again every hour.',
        trigger: { expression: 'last({item})=1', name: 'Backups are not reaching the SFTP server', priority: PAGE.average },
      },
      filtering_reports_unsent: {
        name: 'Monthly filtering reports not emailed', description: 'The reason is under Reports in ClassGuard. It tries again every morning.',
        trigger: { expression: 'last({item})>0', name: 'The monthly filtering report could not be emailed', priority: PAGE.warning },
      },
      updates_failed_24h: {
        name: 'ClassGuard updates that failed, last 24 hours',
        trigger: { expression: 'last({item})>0', name: 'A ClassGuard update failed', priority: PAGE.average },
      },
      stored_passwords_unreadable: {
        name: 'Stored passwords that can\'t be read', description: 'Scrambled with another JWT_SECRET. System Health lists them, to enter them again.',
        trigger: { expression: 'min({item},10m)>0', name: 'ClassGuard can\'t read some of its stored passwords', priority: PAGE.high },
      },
      security_findings_critical: {
        name: 'Critical security findings', description: 'From the latest Security Scan.',
        trigger: { expression: 'last({item})>0', name: 'Security Scan found a critical problem', priority: PAGE.warning },
      },
    },
    async collect() {
      const [r, backup] = await Promise.all([
        one(`SELECT (SELECT cert_expires_at FROM tls_config LIMIT 1) AS cert,
                    (SELECT COUNT(*) FROM update_schedule WHERE status = 'failed' AND COALESCE(completed_at, scheduled_at) > NOW() - INTERVAL '24 hours')::int AS failed,
                    (SELECT COUNT(*) FROM restore_point_tasks WHERE status = 'failed' AND completed_at > NOW() - INTERVAL '24 hours')::int AS restore_failed,
                    (SELECT COUNT(*) FROM filtering_reports WHERE email_error IS NOT NULL)::int AS unsent,
                    (SELECT COUNT(*) FROM security_scan_findings WHERE severity = 'critical' AND scan_id =
                      (SELECT id FROM security_scans WHERE status = 'completed' ORDER BY completed_at DESC LIMIT 1))::int AS critical`),
        scheduledBackup.getScheduleSettings(),
      ]);
      // Backup files stay on the server that makes them, so another one can't tell.
      const on  = backup.schedule !== 'off' && config.node.runCronJobs;
      const age = on ? ageSeconds(scheduledBackup.listBackupFiles()[0]?.mtime) : null;
      const limit = (backup.schedule === 'weekly' ? 8 * 24 : 26) * HOUR;
      const points = config.node.role === 'primary' ? restorePoints.list() : null;
      return {
        certificate_days_left: daysLeft(r.cert),
        backup_age: age,
        // No file yet may only mean backups were switched on today.
        backup_overdue: age == null ? null : flag(age > limit),
        restore_points:    points && points.length,
        restore_point_age: ageSeconds(points?.[0]?.created_at),
        restore_points_failed_24h: r.restore_failed,
        restore_point_servers_behind: points && await restorePoints.serversBehind(),
        screenshots_not_copied: points && await screenshotCopies.behind(),
        screenshots_backup_failed: on ? flag(!!scheduledBackup.screenshotsProblem()) : null,
        sftp_backup_failed: config.node.runCronJobs ? (f => (f == null ? null : flag(f)))(await sftpBackup.failing()) : null,
        filtering_reports_unsent: r.unsent,
        updates_failed_24h: r.failed,
        stored_passwords_unreadable: (await storedSecrets.status()).unreadable.length,
        security_findings_critical: r.critical,
      };
    },
  },
  {
    id: 'syncs', name: 'Syncs', areas: ['integrations', 'roster'],
    metrics: {},
    collect: async () => ({ lists: { syncs: await collectSyncs() } }),
  },
];

// Things there are several of. Zabbix finds them by itself (low-level
// discovery) and makes the items below for each. {name} is its name.
const LISTS = {
  servers: {
    name: 'Servers', macro: 'SERVER',
    metrics: {
      online: { name: 'online', states: ['No', 'Yes'], trigger: { expression: 'max({item},3m)=0', name: 'Server {name} is offline', priority: PAGE.high } },
      active: { name: 'holds the shared address', states: ['No', 'Yes'], trigger: {
        expression: 'last({item},#1)<>last({item},#2)', name: 'Failover: server {name} took or gave up the shared address', priority: PAGE.average, manualClose: true } },
      cpu_pct:    { name: 'CPU use', units: '%', float: true, trigger: { expression: 'min({item},10m)>{$CLASSGUARD.CPU.WARN}', name: 'CPU above {$CLASSGUARD.CPU.WARN}% for 10 minutes on {name}', priority: PAGE.average } },
      memory_pct: { name: 'memory use', units: '%', float: true, trigger: { expression: 'min({item},10m)>{$CLASSGUARD.MEM.WARN}', name: 'Memory above {$CLASSGUARD.MEM.WARN}% for 10 minutes on {name}', priority: PAGE.average } },
      disk_pct:   { name: 'disk use', units: '%', float: true, trigger: { expression: 'last({item})>{$CLASSGUARD.DISK.WARN}', name: 'Disk above {$CLASSGUARD.DISK.WARN}% on {name}', priority: PAGE.high } },
      // For the wall dashboard: -1 is offline, -2 is no numbers.
      cpu_now:    { name: 'CPU on screen', units: '%', float: true },
      memory_now: { name: 'memory on screen', units: '%', float: true },
      disk_now:   { name: 'disk on screen', units: '%', float: true },
      log_backlog: { name: 'DNS log entries waiting to be saved', trigger: {
        expression: 'min({item},10m)>{$CLASSGUARD.BACKLOG.WARN}', name: 'DNS log entries are piling up on {name}', priority: PAGE.warning } },
      security_updates_on: { name: "Ubuntu's automatic security updates on", states: ['No', 'Yes'], trigger: {
        expression: 'max({item},3h)=0', name: "Ubuntu's automatic security updates are off on {name}", priority: PAGE.warning } },
      security_updates_waiting: { name: 'Ubuntu security updates waiting' },
      restart_waiting_days: { name: 'days an Ubuntu update has waited for a restart', description: '0 when no restart is needed.', trigger: {
        expression: 'last({item})>14', name: 'Ubuntu updates on {name} have waited over 14 days for a restart', priority: PAGE.warning } },
      db_lag_bytes: { name: 'database copy behind by', units: 'B', trigger: {
        expression: 'min({item},10m)>{$CLASSGUARD.DBLAG.WARN}', name: 'Database copy on {name} is falling behind', priority: PAGE.average } },
    },
  },
  dhcp: {
    name: 'DHCP subnets', macro: 'SUBNET', prefix: 'DHCP ',
    metrics: {
      leases:   { name: 'leases in use' },
      total:    { name: 'addresses' },
      free:     { name: 'addresses free' },
      declined: { name: 'addresses declined' },
      used_pct: { name: 'pool use', units: '%', float: true, trigger: {
        expression: 'min({item},5m)>{$CLASSGUARD.DHCP.WARN}', name: 'DHCP pool {name} is over {$CLASSGUARD.DHCP.WARN}% used', priority: PAGE.average } },
    },
  },
  // kind: 'people', 'device' or 'list' (websites). A failed sync is an error in Zabbix,
  // except for a website list, which keeps blocking with its last download.
  syncs: {
    name: 'Syncs', macro: 'SYNC', prefix: 'Sync ', fields: ['where', 'path', 'kind'],
    metrics: {
      age:     { name: 'time since it last worked', units: 's' },
      failed:  { name: 'last run failed', states: ['No', 'Yes'], trigger: {
        expression: 'min({item},1h)=1', name: '{name}: sync is failing. See {where} in ClassGuard', priority: PAGE.high, path: true } },
      // Not while it is failing, so one broken sync gives one alarm.
      overdue: { name: 'overdue', states: ['No', 'Yes'], description: 'Only for syncs that run by themselves.', trigger: {
        expression: 'last({item})=1 and min({failed},1h)=0', name: '{name}: no successful sync for too long. See {where} in ClassGuard', priority: PAGE.high, path: true } },
      held:    { name: 'stopped because many accounts are missing', states: ['No', 'Yes'], only: 'people', description: 'People are updated, but nobody is turned off until someone agrees.', trigger: {
        expression: 'last({item})=1', name: '{name}: many accounts are missing, so nobody was turned off. See {where} in ClassGuard', priority: PAGE.high, path: true } },
      skipped: { name: 'left some out', states: ['No', 'Yes'], only: 'people', description: 'The rest is up to date.', trigger: {
        expression: 'last({item})=1', name: '{name}: some people or groups were left out. See {where} in ClassGuard', priority: PAGE.warning, path: true } },
    },
    lower: { kind: 'list', priority: PAGE.warning },
  },
};

// Areas with nothing worth watching from outside. Say why, so the next person
// can tell a decision from something forgotten.
const NOT_MONITORED = {
  class_screens: 'live classroom use', class_activity: 'live classroom use', class_control: 'live classroom use',
  class_unblock: 'counted under unblock_requests', staff_filter: 'settings only', staff_unblock: 'about people', class_cards: 'counted under student_cards', co_teachers: 'access only', classroom_import: 'run by hand', class_chat: 'live classroom use', penalty_box_ask: 'counted under penalty_box_requests', penalty_box_release: 'access only', penalty_box_place: 'access only', class_reports: 'made on request', any_class: 'access only', mac_setup_pause: 'access only', mac_app_update: 'access only', pc_app_update: 'access only', staff_codes: 'about people', lock_history: 'about people', live_view: 'live classroom use',
  my_filters: "part of a teacher's own setup", school_filters: 'setup only', lessons: 'lesson content', ready_slides: 'lesson content', ready_slides_all: 'lesson content', gradebook: 'about people', classpulse: 'settings only',
  phone_directory: 'a list to read', phones: 'a list to read, the phones are not run by ClassGuard',
  screen_time: 'about people', mac_app_use: 'about people', account_types: 'setup only', turn_on_accounts: 'access only', impersonate_users: 'access only',
  passive_classes: 'setup only', lockdown_apps: 'setup only', picture_exceptions: 'setup only, requests count as unblock requests', filter_groups: 'setup only', groups: 'setup only', category_import: 'run by hand', chat_audit: 'about people',
  device_view_audit: 'an audit trail', web_activity: 'a list to read, the pages themselves count under browser_history', history_export: 'about people, recorded in the device view audit', ai_classifier: 'settings only', ai_chat_settings: 'settings only',
  infoseciq: 'another service', dns_records: 'setup only', site_address: 'done once, the certificate is under high availability', radius_secrets: 'access only', network_tools: 'run by hand',
  lost_mode: 'an action', mac_location_mode: 'a setting', bell_schedule: 'setup only', api_tokens: 'setup only',
  knowledge_base: 'help text',
};

// Only what is set up, so nothing alerts for a service a school doesn't use, and
// turning one off ends its alarm. maxHours is set for syncs that run by themselves.
async function collectSyncs() {
  const [{ rows: settings }, { rows: controllers }, { rows: rosters }, { rows: blocklists }, { rows: categories }] = await Promise.all([
    query(`SELECT key, value FROM settings WHERE value <> '' AND (key = ANY($1) OR key ~ '^last_(google|google_devices|classroom|mosyle|snipeit|zammad|infoseciq)_(sync|error|error_kind)$')`, [CONFIG_KEYS]),
    query('SELECT id, name, last_sync, last_error FROM network_controllers WHERE is_active ORDER BY created_at'),
    query('SELECT id, name, last_sync, last_error, last_error_kind FROM oneroster_sources WHERE is_active ORDER BY created_at'),
    query('SELECT id, name, last_synced_at, last_error, created_at FROM blocklist_sources WHERE is_active ORDER BY name'),
    query('SELECT slug, name, last_synced_at, last_error, created_at FROM category_sources WHERE is_active ORDER BY name'),
  ]);
  const s = Object.fromEntries(settings.map(r => [r.key, r.value]));
  const on = configured(s);
  const INTEGRATIONS = { where: 'Integrations', path: '/admin/integrations' };
  const ROSTER       = { where: 'Roster Sync', path: '/admin/roster' };
  const out = [];
  const add = (id, name, kind, page, { at, error, errorKind }, maxHours) => {
    const age  = ageSeconds(at);
    const what = error ? (kind === 'people' && errorKind) || 'failed' : null;
    out.push({
      id, name, kind, ...page, age, failed: flag(what === 'failed'), overdue: flag(maxHours && age > maxHours * HOUR),
      ...(kind === 'people' && { held: flag(what === 'held'), skipped: flag(what === 'skipped') }),
    });
  };
  const saved = (key) => ({ at: s[`last_${key}_sync`], error: s[`last_${key}_error`], errorKind: s[`last_${key}_error_kind`] });
  const tried = (key) => !!(s[`last_${key}_sync`] || s[`last_${key}_error`]);
  // People and classes join the nightly run after the first sync by hand.
  if (on.google && tried('google'))    add('google', 'Google users and groups', 'people', INTEGRATIONS, saved('google'), 36);
  if (on.google && tried('classroom')) add('classroom', 'Google Classroom', 'people', ROSTER, saved('classroom'), 36);
  if (on.google)    add('google_devices', 'Google devices', 'device', INTEGRATIONS, saved('google_devices'), 36);
  if (on.mosyle)    add('mosyle', 'Mosyle', 'device', INTEGRATIONS, saved('mosyle'), 36);
  if (on.snipeit)   add('snipeit', 'Snipe-IT', 'device', INTEGRATIONS, saved('snipeit'), 36);
  // These two only sync when someone asks.
  if (on.zammad)    add('zammad', 'Zammad', 'device', INTEGRATIONS, saved('zammad'));
  if (on.infoseciq) add('infoseciq', 'Infosec IQ', 'device', INTEGRATIONS, saved('infoseciq'));
  for (const c of controllers) add(`network-${c.id}`, c.name, 'device', { where: 'Network Infrastructure', path: '/admin/network' }, { at: c.last_sync, error: c.last_error }, 1);
  for (const r of rosters)     add(`oneroster-${r.id}`, r.name, 'people', ROSTER, { at: r.last_sync, error: r.last_error, errorKind: r.last_error_kind }, 36);
  // One each, so an alert says which list. A list that was added long ago and
  // never downloaded is overdue too.
  const addList = (id, name, page, l, maxHours) => out.push({
    id, name, kind: 'list', ...page, age: ageSeconds(l.last_synced_at), failed: flag(l.last_error), overdue: flag(ageSeconds(l.last_synced_at || l.created_at) > maxHours * HOUR),
  });
  for (const b of blocklists) addList(`blocklist-${b.id}`, `Blocklist ${b.name}`, { where: 'Blocklists', path: '/admin/blocklists' }, b, 50);
  for (const c of categories) addList(`category-${c.slug}`, `Category list ${c.name}`, { where: 'Categories', path: '/admin/categories' }, c, 9 * 24);
  return out;
}

// ---------------------------------------------------------------------------
// Collecting
// ---------------------------------------------------------------------------
const cache = new Map(); // section id -> { at, value, pending }

async function refresh(section, entry) {
  entry.pending ||= section.collect()
    .then(value => { entry.value = value; entry.at = Date.now(); })
    .finally(() => { entry.pending = null; });
  return entry.pending;
}

// A slow section answers with its last value while it is counted again, so
// Zabbix never waits for it after the first time.
async function readSection(section) {
  if (!cache.has(section.id)) cache.set(section.id, { at: 0, value: null, pending: null });
  const entry = cache.get(section.id);
  const age   = Date.now() - entry.at;
  if (section.slow && entry.value && age < 3 * SLOW_MS) {
    if (age > SLOW_MS) refresh(section, entry).catch(err => console.error(`[system-metrics] ${section.id}:`, err.message));
  } else if (age > FAST_MS) {
    await refresh(section, entry);
  }
  return entry.value;
}

// Something that can't be told is left out, and Zabbix keeps waiting for it. A
// 0 would look like a real count.
const known = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

async function collect() {
  const out = { version: config.version, uptime: Math.round(process.uptime()), sections_failed: 0 };
  // A list that couldn't be read is left out. An empty one would tell Zabbix
  // that every server or sync is gone.
  await Promise.all(SECTIONS.map(async (section) => {
    try {
      const { lists = {}, ...values } = await readSection(section);
      Object.assign(out, known(values));
      for (const [name, items] of Object.entries(lists)) out[name] = items.map(known);
    } catch (err) {
      out.sections_failed++;
      console.error(`[system-metrics] ${section.id}:`, err.message);
    }
  }));
  if (out.passive_mode_on === 0) out.passive_mode_would_block = -1;
  else if (out.passive_mode_on === 1 && 'dns_would_block_24h' in out) out.passive_mode_would_block = out.dns_would_block_24h;
  return out;
}

module.exports = { SECTIONS, LISTS, NOT_MONITORED, collect, clearCache: () => cache.clear() };
