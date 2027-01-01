const redis  = require('./redis');
const config = require('./config');
const { api, keep, recent } = require('./memory');

const POLICY_TTL         = 60;   // seconds
const DEVICE_TTL         = 300;
const ALLOWLIST_TTL      = 60;
const SUBNET_POLICY_TTL  = 60;
const NETWORK_POLICY_TTL = 60;
const ALLOWLIST_KEY      = 'classguard:district-allow-list';
const SUBNET_POLICIES_KEY = 'classguard:dns:subnet-policies';
const NETWORK_POLICY_KEY  = 'classguard:dns:network-policy';
const DEFAULT_POLICY = { mode: 'standard', resolvedAllowDomains: [], resolvedDenyDomains: [], activeBloclistIds: [], blockedCategories: [], allowedCategories: [] };

// For when Redis is away: who was on an address a moment ago, and which students
// were in a lesson or a penalty box. Everyone else follows the network's policy.
const recentDevices   = recent(20_000, 10 * 60_000);
const restrictedStudents = recent(5_000, 60 * 60_000);
// For when the backend is away. Not longer, or a lesson would never end.
const LAST_POLICY_TTL = 3600;
const RETRY_TTL       = 15;

function policyKey(studentId, location) { return `student:policy:${studentId}:${location}`; }
function deviceKey(ip)        { return `device:${ip}`; }

/**
 * Look up the device record for a source IP.
 * Returns { studentId, deviceId, policyId } or null if unknown.
 *
 * routes/extension.js writes this key as JSON {studentId, deviceId} on every
 * /register and /heartbeat call. (It used to write a bare studentId string,
 * which this function JSON.parse()'d — always throwing, silently caught,
 * always returning null, so no DNS query was EVER attributed to a student
 * via this path: confirmed live, 0 of several thousand dns_logs rows had a
 * user_id. Fixed alongside switching the wire format to JSON so deviceId —
 * the device's MAC-resolved devices.id, see extension.js — could ride along
 * too.) Old plain-string keys (8h TTL) may still be live right after this
 * deploys, so a bare string is treated as a legacy studentId-only value
 * rather than failing the read.
 */
async function getDevice(ip) {
  let raw;
  try {
    raw = await redis.get(deviceKey(ip));
    if (raw) recentDevices.set(ip, raw); else recentDevices.delete(ip);
  } catch { raw = recentDevices.get(ip); }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return { studentId: parsed.studentId, deviceId: parsed.deviceId ?? null, policyId: parsed.policyId ?? null, seenAt: parsed.at ?? 0 };
  } catch {
    return { studentId: raw, deviceId: null, policyId: null }; // legacy plain-string value
  }
}

/**
 * Register or refresh a device→student mapping in Redis. Not currently
 * called (routes/extension.js writes the key directly), kept for parity —
 * must stay in the same JSON format getDevice() reads.
 */
async function setDevice(ip, studentId, deviceId = null) {
  await redis.set(deviceKey(ip), JSON.stringify({ studentId, deviceId }), 'EX', DEVICE_TTL);
}

/**
 * Load the effective policy for a student, location-aware: on-campus vs
 * off-campus is classified from sourceIp against documented school subnets,
 * so a student's OU/group/student-level assignment can differ by location
 * (e.g. a more restrictive policy while physically at school).
 * Tries Redis first, then the backend, then the last known policy, for an hour.
 * Returns the default pass-through policy if the student is unknown.
 */
async function getPolicy(studentId, sourceIp) {
  if (!studentId) return DEFAULT_POLICY;

  const location = await resolveLocation(sourceIp);
  const key = policyKey(studentId, location);

  const note = (policy) => {
    if (policy?.lastKnown) return policy; // from below, so not news
    if (['lesson', 'penalty_box'].includes(policy?.mode)
      || policy?.lessonDenyDomains?.length || policy?.lessonBlockedCategories?.length) restrictedStudents.set(key, policy);
    else restrictedStudents.delete(key);
    return policy;
  };

  let raw;
  try { raw = await redis.get(key); } catch { return restrictedStudents.get(key) || DEFAULT_POLICY; }
  if (raw) {
    try { return note(JSON.parse(raw)); } catch {}
  }

  try {
    const data = await api(`/users/${studentId}/effective-policy`, { location });
    const json = JSON.stringify(data);
    await Promise.all([
      redis.set(key, json, 'EX', POLICY_TTL), redis.set(`${key}:last`, json, 'EX', LAST_POLICY_TTL),
    ]).catch(() => {});
    return note(data);
  } catch {
    let last = null;
    try { last = JSON.parse(await redis.get(`${key}:last`)); } catch {}
    last ||= restrictedStudents.get(key) || DEFAULT_POLICY;
    // So the next lookups don't each wait for the backend.
    await redis.set(key, JSON.stringify({ ...last, lastKnown: true }), 'EX', RETRY_TTL).catch(() => {});
    return last;
  }
}

/**
 * Invalidate a student's policy cache (called when policy changes) — clears
 * both location variants since we don't know which one is currently cached.
 */
async function invalidatePolicy(studentId) {
  await redis.del(policyKey(studentId, 'on_campus'), policyKey(studentId, 'off_campus'), policyKey(studentId, 'any'));
}

/**
 * District Allow List: [{ domain, inLessons }].
 * Cached in Redis for 5 minutes; fetched from backend API on miss.
 * inLessons: also open in classes that limit websites and in the Penalty Box.
 */
async function getGlobalAllowlist() {
  return await keep(ALLOWLIST_KEY, ALLOWLIST_TTL, async () => {
    const data = await api('/ai/allowlist');
    return Array.isArray(data) ? data.map(r => ({ domain: r.domain, inLessons: r.in_lessons !== false })) : [];
  }) || [];
}

async function invalidateGlobalAllowlist() {
  await redis.del(ALLOWLIST_KEY);
}

// ---------------------------------------------------------------------------
// Conditional forwarding zones — loaded from backend, cached 5 minutes.
// Returns array of { domain, forwardTo: [servers, in order] } for matching against query names.
// ---------------------------------------------------------------------------
const FORWARD_ZONES_KEY = 'classguard:forward-zones';
const FORWARD_ZONES_TTL = 300;

async function getForwardZones() {
  return await keep(FORWARD_ZONES_KEY, FORWARD_ZONES_TTL, async () => {
    const data = await api('/network/dns-forward-zones');
    return (Array.isArray(data) ? data : [])
      .filter(z => z.is_active)
      .map(z => ({ domain: z.domain.toLowerCase(), forwardTo: [z.forward_to, ...(z.forward_to_backup || [])] }));
  }) || [];
}

// ---------------------------------------------------------------------------
// DNS engine settings (Settings -> DNS & Retention) — upstream resolvers,
// block-page IPs, cache TTL. These previously saved successfully to the
// `dns.*` settings table via PUT /api/v1/dns/settings but were never
// actually read by dns-engine anywhere — it only ever read the static
// .env values baked in at container start. Fixed by reading live here,
// same cached-fetch shape as getForwardZones above. Uses the .env-sourced
// config.js defaults if a value isn't set or was never read,
// so an admin who's never touched this page gets identical behavior to
// before this existed.
// ---------------------------------------------------------------------------
const DNS_SETTINGS_KEY = 'classguard:dns-engine-settings';
const DNS_SETTINGS_TTL = 60;

async function getDnsEngineSettings() {
  return await keep(DNS_SETTINGS_KEY, DNS_SETTINGS_TTL, async () => engineSettings(await api('/dns/settings') || {}))
    || engineSettings({});
}

function engineSettings(fetched) {
  // upstream_ipv4/upstream_ipv6 are comma-separated lists — as many resolvers
  // as an admin wants to configure for each, tried in order. Nobody's
  // required to fill more than one; this is just an option for districts
  // that want it (e.g. several internal/regional resolvers, or several
  // public ones for redundancy).
  const parseList = (raw) => (raw || '').split(',').map(s => s.trim()).filter(Boolean);

  const upstreamIpv4 = parseList(fetched.upstream_ipv4);
  const upstreamIpv6 = parseList(fetched.upstream_ipv6);

  return {
    upstreamIpv4: upstreamIpv4.length ? upstreamIpv4 : [config.dns.upstreamPrimary, config.dns.upstreamSecondary].filter(Boolean),
    upstreamIpv6,
    blockPageIp:   fetched.block_page_ip   || config.dns.blockPageIp,
    blockPageIpv6: fetched.block_page_ipv6 || config.dns.blockPageIpv6,
    cacheTtl:      parseInt(fetched.cache_ttl, 10) || config.cache.ttl,
  };
}

// ---------------------------------------------------------------------------
// Subnet-based policy lookup for devices without a registered student
// (iPads, BYOD, guest networks — DNS filtering without the extension)
// ---------------------------------------------------------------------------

function ipToInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  return parts.reduce((acc, b) => ((acc * 256) >>> 0) + parseInt(b, 10), 0) >>> 0;
}

function ipInSubnet(ip, cidr) {
  try {
    const [network, bits] = cidr.split('/');
    const prefixLen = bits !== undefined ? parseInt(bits, 10) : 32;
    const mask      = prefixLen === 0 ? 0 : ((~0 << (32 - prefixLen)) >>> 0);
    const ipInt     = ipToInt(ip);
    const netInt    = ipToInt(network);
    if (ipInt === null || netInt === null) return false;
    return (ipInt & mask) === (netInt & mask);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// On-campus vs off-campus classification — used to pick the right
// location-specific policy assignment for an identified student.
// ---------------------------------------------------------------------------
const ONCAMPUS_SUBNETS_KEY = 'classguard:dns:oncampus-subnets';
const ONCAMPUS_SUBNETS_TTL = 300; // 5 minutes

const list = (path) => async () => {
  const data = await api(path);
  return Array.isArray(data) ? data : [];
};

async function getOnCampusSubnets() {
  return await keep(ONCAMPUS_SUBNETS_KEY, ONCAMPUS_SUBNETS_TTL, list('/policies/oncampus-subnets')) || [];
}

async function resolveLocation(ip) {
  if (!ip) return 'any';
  const subnets = await getOnCampusSubnets();
  return subnets.some(cidr => ipInSubnet(ip, cidr)) ? 'on_campus' : 'off_campus';
}

async function getSubnetPolicy(ip) {
  const assignments = await keep(SUBNET_POLICIES_KEY, SUBNET_POLICY_TTL, list('/policies/subnet-assignments')) || [];

  // Most-specific (longest prefix) subnet wins
  let match = null;
  let matchBits = -1;
  for (const entry of assignments) {
    if (!entry.subnet || !entry.policy) continue;
    const bits = parseInt(entry.subnet.split('/')[1] ?? '32', 10);
    if (bits > matchBits && ipInSubnet(ip, entry.subnet)) {
      match     = entry.policy;
      matchBits = bits;
    }
  }
  return match || null;
}

async function invalidateSubnetPolicies() {
  await redis.del(SUBNET_POLICIES_KEY);
}

// ---------------------------------------------------------------------------
// Network-wide DNS floor — one policy enforced for EVERY query regardless of
// identity. The per-student/OU chain (getPolicy above) is extension-only now;
// DNS only ever applies this floor (plus lesson/penalty_box mode overrides).
// ---------------------------------------------------------------------------
// → null only when no policy was ever received, such as on a new server whose
// backend hasn't started yet. The resolver then answers "can't say".
async function getNetworkPolicy() {
  return keep(NETWORK_POLICY_KEY, NETWORK_POLICY_TTL, () => api('/policies/network-policy'));
}

// ---------------------------------------------------------------------------
// Override code check — set by the backend when a valid override code is used.
// Key: classguard:override:{ip}:{domain}, TTL = remaining code validity.
// ---------------------------------------------------------------------------
async function getOverrideForIp(ip, domain) {
  try {
    // A code for example.org also opens www.example.org.
    const parts = domain.split('.');
    const names = parts.slice(0, -1).map((_, i) => parts.slice(i).join('.'));
    const found = await redis.mget(names.map(name => `classguard:override:${ip}:${name}`));
    return found.some(val => val !== null);
  } catch { return false; }
}

// ---------------------------------------------------------------------------
// Passive mode, once called dry run — all filtering bypassed, queries still
// resolved and logged with action='dry_run_blocked' to show what would have
// been blocked. The Redis key only has an end time if one was chosen
// (backend/src/services/dryRun.js).
// If Redis can't be read, the last answer still counts: the checks below fail
// closed, and a short outage must not block a school that is only watching.
// ---------------------------------------------------------------------------
const DRY_RUN_KEY = 'classguard:dry-run';
let lastDryRun = null;

async function getDryRunState() {
  try {
    const raw = await redis.get(DRY_RUN_KEY);
    try { lastDryRun = JSON.parse(raw); } catch { lastDryRun = null; }
  } catch { /* keep the last answer */ }
  if (!lastDryRun) return { active: false };
  if (lastDryRun.expiresAt && Date.now() > lastDryRun.expiresAt) return { active: false };
  return { active: true, expiresAt: lastDryRun.expiresAt };
}

// Passive mode's test classes get real blocking. An address only counts while
// the student's Chrome is still checking in from it (every 30 seconds), so the
// next device to get the address isn't blocked in their place.
const TEST_STUDENTS_KEY = 'classguard:passive-test-students';
const CHECKED_IN_MS     = 3 * 60_000;

async function isTestDevice(device) {
  if (!device?.studentId || Date.now() - device.seenAt > CHECKED_IN_MS) return false;
  return (await redis.sismember(TEST_STUDENTS_KEY, device.studentId)) === 1;
}

module.exports = {
  getDevice, setDevice, getPolicy, invalidatePolicy,
  getGlobalAllowlist, invalidateGlobalAllowlist,
  getForwardZones,
  getDnsEngineSettings,
  getSubnetPolicy, invalidateSubnetPolicies,
  getNetworkPolicy,
  getOverrideForIp,
  resolveLocation,
  getDryRunState, isTestDevice,
};
