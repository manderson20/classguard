const DNS            = require('dns2');
const { Packet }     = DNS;
const blocklist      = require('./blocklistLoader');
const categoryLookup = require('./categoryLookup');
const localRecords   = require('./localRecords');
const cache          = require('./cache');
const upstream       = require('./upstream');
const policyCache    = require('./policyCache');
const { logQuery }   = require('./logger');
const { recent }     = require('./memory');
const { siteRule, districtRule } = require('./siteRules');

function isInAllowList(domain, allowList) {
  if (!allowList || allowList.length === 0) return false;
  const lower = domain.toLowerCase();
  return allowList.some(entry => {
    const e = entry.toLowerCase();
    return lower === e || lower.endsWith(`.${e}`);
  });
}

// The blocklist and categories are only in Redis. While it's away, a site that
// was looked up in the last day is treated as it was then. → null for any other.
const checked = recent(50_000, 24 * 60 * 60_000);

async function checkLists(domain) {
  try {
    const [isBlocked, category] = await Promise.all([
      blocklist.isBlocked(domain), categoryLookup.getCategoryForDomain(domain),
    ]);
    const found = { isBlocked, category };
    checked.set(domain, found);
    return found;
  } catch {
    return checked.get(domain) || null;
  }
}

// A policy can name the blocklists it uses (blocklistIds). A site on any list is
// then looked up in those. If that fails, it counts as listed.
const onPolicyLists = (domain, policy) => !policy?.blocklistIds
  || blocklist.isBlocked(domain, policy.blocklistIds).catch(() => true);

/**
 * Core resolution function — DNS answer is returned BEFORE the log write.
 * All logQuery() calls are fire-and-forget to keep resolution latency near zero.
 */
async function resolveQuery(name, typeNum, sourceIp) {
  const domain    = name.toLowerCase().replace(/\.$/, '');
  let   studentId = null;
  let   deviceId  = null;
  let   policyId  = null;

  // --- 0. Local authoritative records (managed in ClassGuard) -------------
  // Checked before all filtering — infrastructure queries (printers, servers)
  // are answered directly without touching the student policy pipeline.
  // The forwarding-zone list is read alongside it (step 1 below), so neither
  // fast path waits on the filtering lookups further down.
  const [local, fwdZones] = await Promise.all([
    localRecords.lookupLocal(domain, typeNum).catch(() => null),
    policyCache.getForwardZones().catch(() => []),
  ]);
  if (local) {
    logQuery({ domain, action: 'local', sourceIp, studentId: null, deviceId: null, policyId: null, lessonSessionId: null, blockReason: null });
    if (!local.target) return { action: 'allowed', answers: local.answers };
    // An alias for a name elsewhere: that name goes through everything below.
    const rest = await resolveQuery(local.target, typeNum, sourceIp);
    return { ...rest, answers: [...local.answers, ...(rest.answers || [])] };
  }

  // --- 1. Conditional forwarding zones — highest priority of all ----------
  // AD internal zones (school.local, corp.example.com) go directly to the
  // configured DC/resolver. No filtering, no logging of internal queries.
  const fwdZone  = fwdZones.find(z => domain === z.domain || domain.endsWith(`.${z.domain}`));
  if (fwdZone) {
    return { action: 'allowed', ...await forwardToSpecific(domain, typeNum, fwdZone.forwardTo) };
  }

  // Everything else the pipeline below might need is an independent Redis
  // read, so issue them all at once instead of awaiting each in turn:
  // concurrent commands share one pipelined round trip on the ioredis
  // connection, where the old sequential chain paid ~10 round trips per query
  // (measured ~0.9ms of pure Redis latency on every answer). The results are
  // consumed in the same order, with the same failure handling, as when each
  // step awaited its own lookup; the reads a given query ends up not needing
  // are cheap.
  const [
    device, subnetPolicy, networkPolicy,
    dryRunState, globalAllowList, hasOverride, lists,
  ] = await Promise.all([
    policyCache.getDevice(sourceIp).catch(() => null),
    policyCache.getSubnetPolicy(sourceIp).catch(() => null),
    policyCache.getNetworkPolicy().catch(() => null),
    policyCache.getDryRunState().catch(() => ({ active: false })),
    policyCache.getGlobalAllowlist().catch(() => []),
    policyCache.getOverrideForIp(sourceIp, domain).catch(() => false),
    checkLists(domain),
  ]);

  // --- 2. Device lookup ---------------------------------------------------
  if (device) {
    studentId = device.studentId;
    deviceId  = device.deviceId;
    policyId  = device.policyId;
  }

  // --- 3. Policy load -----------------------------------------------------
  // DNS-level filtering is now a single network-wide floor, enforced for
  // EVERY query regardless of identity — the per-student/OU policy chain is
  // extension-only (it can only add restrictions on top of the floor, never
  // remove from it; the extension also has URL-path granularity DNS can't).
  // The one identity-aware exception is mode: an active lesson session or
  // penalty box is a deliberate, temporal full-network override and still
  // needs to be enforced here, not just at the extension.
  let policy;
  let lesson = null;
  // Tags dns_logs so a teacher can scope a student's history to a class
  // session, in monitor-only sessions too.
  let lessonSessionId = null;
  let openForPerson = []; // by an approved unblock request
  if (studentId) {
    // Depends on the device lookup, so it's the one read left sequential.
    const ouPolicy = await policyCache.getPolicy(studentId, sourceIp).catch(() => null);
    lessonSessionId = ouPolicy?.lessonSessionId || null;
    if (ouPolicy?.mode === 'penalty_box') {
      policy = ouPolicy;
    } else {
      // A class adds its own limits. What it lets through still has to pass
      // the network's rules, like any other lookup.
      // Subnets add to those rules once policies inherit. Until then, a subnet's
      // policy is only for devices without a student.
      policy = networkPolicy?.closest ? subnetPolicy || networkPolicy : networkPolicy;
      lesson = ouPolicy;
      openForPerson = ouPolicy?.siteAccess || [];
    }
  } else {
    policy = subnetPolicy || networkPolicy;
  }
  // The policy's own list has the sites opened for it or for the whole district.
  const isOpened = isInAllowList(domain, [...openForPerson, ...(policy?.siteAccess || [])]
    .filter(s => !s.until || new Date(s.until) > new Date()).map(s => s.host));
  const mode   = policy?.mode || 'standard';

  // Policies that inherit by level: the closest level's rule counts, except that
  // nothing opens what the District policy blocks (siteRules.js).
  const byLevel = !!policy?.closest && mode !== 'penalty_box';
  const alwaysOpen = isInAllowList(domain, globalAllowList.filter(s => s.inLessons).map(s => s.domain));

  const allowList = [
    ...(policy?.resolvedAllowDomains || []),
    // What the district allows, apart from classes and the Penalty Box. One of the levels when policies inherit.
    ...(mode === 'penalty_box' || byLevel ? [] : globalAllowList.map(s => s.domain)),
  ];

  // --- 3.5. Passive mode check (once called dry run) ----------------------
  // When active, every filtering decision that would normally block is
  // logged as 'dry_run_blocked' and the query is forwarded anyway.
  // Local records and conditional forwarding zones (above) are unaffected —
  // they are infrastructure, not content filtering.
  const isDryRun = dryRunState.active
    && !await policyCache.isTestDevice(device).catch(() => false);

  // --- 4. District Allow List, where marked "Stays Open in Lessons" --------
  // This runs before ANY policy block including lesson/penalty_box mode. With
  // policies that inherit, a level below the district may still block the site.
  if (alwaysOpen && !byLevel) {
    return forwardAndLog(domain, typeNum, sourceIp, studentId, deviceId, policyId, lessonSessionId, isDryRun);
  }

  // --- 4.5. The class a student is in -------------------------------------
  const closedInClass = lesson && !alwaysOpen && (lesson.mode === 'lesson'
    ? !isInAllowList(domain, lesson.resolvedAllowDomains || [])
    : !isInAllowList(domain, lesson.lessonAllowDomains || [])
      && (isInAllowList(domain, lesson.lessonDenyDomains || [])
        || (!!lists?.category && (lesson.lessonBlockedCategories || []).includes(lists.category))));
  if (closedInClass) {
    if (isDryRun) {
      logQuery({ domain, action: 'dry_run_blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: 'lesson_mode', dryRun: true });
      return dryRunForward(domain, typeNum);
    }
    logQuery({ domain, action: 'blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: 'lesson_mode' });
    return { action: 'blocked', answers: [], blockReason: 'lesson_mode' };
  }

  // --- 5. Explicit allow-list check (per-policy) --------------------------
  if (byLevel && mode === 'standard' && !hasOverride && !isOpened && siteRule(domain, policy.resolvedAllowDomains, policy.resolvedDenyDomains) === 'allow') {
    let reason = districtRule(domain, policy.final);
    if (reason === undefined) {
      if (!lists && !isDryRun) return unavailable({ domain, sourceIp, studentId, deviceId, policyId, lessonSessionId });
      const { blocklists = [], categories = [] } = policy.final || {};
      if (lists?.isBlocked && blocklists.length && await onPolicyLists(domain, { blocklistIds: blocklists })) reason = 'blocklist';
      else if (lists?.category && categories.includes(lists.category)) reason = `category:${lists.category}`;
    }
    if (reason && isDryRun) {
      logQuery({ domain, action: 'dry_run_blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: reason, dryRun: true, wouldPolicyId: policy.levels?.[0]?.id || 'none' });
      return dryRunForward(domain, typeNum);
    }
    if (reason) {
      logQuery({ domain, action: 'blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: reason });
      return { action: 'blocked', answers: [], blockReason: reason };
    }
    return forwardAndLog(domain, typeNum, sourceIp, studentId, deviceId, policyId, lessonSessionId, isDryRun);
  }
  if (!byLevel && isInAllowList(domain, allowList)) {
    return forwardAndLog(domain, typeNum, sourceIp, studentId, deviceId, policyId, lessonSessionId, isDryRun);
  }

  // --- 6. Mode-based restrictions -----------------------------------------
  if (mode === 'penalty_box') {
    if (isDryRun) {
      logQuery({ domain, action: 'dry_run_blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: 'penalty_box', dryRun: true });
      return dryRunForward(domain, typeNum);
    }
    logQuery({ domain, action: 'blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: 'penalty_box' });
    return { action: 'blocked', answers: [], blockReason: 'penalty_box' };
  }

  if (mode === 'open') {
    return forwardAndLog(domain, typeNum, sourceIp, studentId, deviceId, policyId, lessonSessionId, isDryRun);
  }

  // No policy has ever reached this server, so nobody can say what it blocks.
  if (!policy && !isDryRun) {
    return unavailable({ domain, sourceIp, studentId, deviceId, policyId, lessonSessionId });
  }

  // --- 6.5. Override code check -------------------------------------------
  // Admin-generated temporary codes, and sites opened by approving an unblock
  // request, bypass blocklist/category blocks.
  // Does NOT bypass penalty_box or lesson modes (those are checked above).
  // CIPA-floor categories can't be opened either way (backend, siteAccess.js).
  if (mode === 'standard') {
    if (hasOverride || isOpened) {
      return forwardAndLog(domain, typeNum, sourceIp, studentId, deviceId, policyId, lessonSessionId, isDryRun);
    }
  }

  // --- 6.7. The policy's own blocked sites --------------------------------
  // Same precedence as the policy simulator: after the allow lists, before
  // the shared blocklists.
  if (isInAllowList(domain, policy?.resolvedDenyDomains || [])) {
    if (isDryRun) {
      logQuery({ domain, action: 'dry_run_blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: 'deny_list', dryRun: true, wouldPolicyId: policy?.id || 'none' });
      return dryRunForward(domain, typeNum);
    }
    logQuery({ domain, action: 'blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: 'deny_list' });
    return { action: 'blocked', answers: [], blockReason: 'deny_list' };
  }

  // --- 6.8. Default-deny check -------------------------------------------
  // Policies with defaultAction='block' (allowlist-only mode) block every
  // domain that didn't pass the allowlist checks above. Blocklists and
  // category rules are irrelevant here — we're already blocking everything.
  if (mode === 'standard' && (policy?.defaultAction || 'allow') === 'block') {
    if (isDryRun) {
      logQuery({ domain, action: 'dry_run_blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: 'default_deny', dryRun: true, wouldPolicyId: policy?.id || 'none' });
      return dryRunForward(domain, typeNum);
    }
    logQuery({ domain, action: 'blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: 'default_deny' });
    return { action: 'blocked', answers: [], blockReason: 'default_deny' };
  }

  // --- 7. Blocklist check (standard mode) ---------------------------------
  // A site that can't be checked isn't let through (see unavailable()).
  // Passive mode bypasses even this — the point is to see what resolves unfiltered.
  if (!lists) {
    if (isDryRun) {
      logQuery({ domain, action: 'dry_run_blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: 'safety_check_unavailable', dryRun: true });
      return dryRunForward(domain, typeNum);
    }
    return unavailable({ domain, sourceIp, studentId, deviceId, policyId, lessonSessionId });
  }
  if (lists.isBlocked && await onPolicyLists(domain, policy)) {
    if (isDryRun) {
      logQuery({ domain, action: 'dry_run_blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: 'blocklist', dryRun: true });
      return dryRunForward(domain, typeNum);
    }
    logQuery({ domain, action: 'blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: 'blocklist' });
    return { action: 'blocked', answers: [], blockReason: 'blocklist' };
  }

  // --- 7.5. Category check ------------------------------------------------
  // One Redis HGET (pipelined across parent domains) — sub-millisecond.
  const category       = lists.category;
  const blockedCats    = policy?.blockedCategories || [];

  if (category && blockedCats.includes(category)) {
    if (isDryRun) {
      logQuery({ domain, action: 'dry_run_blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: `category:${category}`, dryRun: true, wouldPolicyId: policy?.id || 'none' });
      return dryRunForward(domain, typeNum);
    }
    logQuery({ domain, action: 'blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: `category:${category}` });
    return { action: 'blocked', answers: [], blockReason: `category:${category}` };
  }

  // --- 8. Allowed — forward to upstream -----------------------------------
  return forwardAndLog(domain, typeNum, sourceIp, studentId, deviceId, policyId, lessonSessionId, isDryRun);
}

/**
 * For a site that can't be checked now. The device gets "server failed" instead
 * of the block page, so it asks its next DNS server, which may be able to.
 */
function unavailable(entry) {
  logQuery({ ...entry, action: 'blocked', blockReason: 'safety_check_unavailable' });
  return { action: 'unavailable', answers: [], rcode: Packet.RCODE.SERVFAIL };
}

/**
 * Forward to upstream and log the outcome — shared by every call site above.
 * A domain that genuinely doesn't resolve (NXDOMAIN/SERVFAIL/REFUSED, or the
 * upstream being unreachable) is treated as blocked so the student lands on
 * the block page instead of a bare, confusing browser DNS error. This is
 * distinct from a domain that exists but simply has no record of the
 * queried type (e.g. AAAA-only domain queried for A) — forwardToUpstream()
 * only returns null for the former; the latter still returns a normal,
 * empty answers array and is left alone. During passive mode the
 * device gets the real failure instead, since nothing may be blocked.
 */
/**
 * Forward and return real answers without blocking — used by all dry-run call
 * sites. The log entry is written by the caller (with the specific blockReason)
 * before this is called, so we don't log again here.
 */
async function dryRunForward(domain, typeNum) {
  const { answers, rcode, authorities } = await forwardToUpstream(domain, typeNum);
  return { action: 'dry_run_blocked', answers: answers || [], rcode, authorities };
}

async function forwardAndLog(domain, typeNum, sourceIp, studentId, deviceId, policyId, lessonSessionId = null, isDryRun = false) {
  const { answers, cacheHit, rcode, authorities } = await forwardToUpstream(domain, typeNum);
  if (answers === null && isDryRun) {
    logQuery({ domain, action: 'allowed', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: 'unresolvable' });
    return { action: 'unresolvable', answers: [], rcode, authorities };
  }
  if (answers === null) {
    logQuery({ domain, action: 'blocked', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: 'unresolvable' });
    return { action: 'blocked', answers: [], blockReason: 'unresolvable' };
  }
  logQuery({ domain, action: 'allowed', sourceIp, studentId, deviceId, policyId, lessonSessionId, blockReason: null, cacheHit });
  return { action: 'allowed', answers, authorities };
}

// rcodes that mean "this name does not actually resolve" — distinct from
// NOERROR-with-zero-answers, which just means the domain exists but has no
// record of the queried type (a totally normal, common case: an AAAA-only
// domain queried for A, a CNAME-only name, etc.) and must NOT be treated as
// a failure or it would block-page perfectly healthy sites.
const UNRESOLVABLE_RCODES = new Set([
  Packet.RCODE.NXDOMAIN, Packet.RCODE.SERVFAIL, Packet.RCODE.REFUSED,
]);

/**
 * Forward to upstream resolver with Redis response caching.
 * Returns null (not []) when the domain genuinely doesn't resolve, so
 * callers can route that case to the block page instead of silently
 * returning an empty-but-valid-looking response.
 */
async function forwardToUpstream(domain, typeNum) {
  const cached = await cache.get(domain, typeNum).catch(() => null);
  if (cached) return { answers: cached, cacheHit: true };

  try {
    const result = await upstream.resolve(domain, typeNum);
    const answers = result?.answers || [];
    // With no answers, this says how long devices may remember that.
    const authorities = answers.length ? [] : result?.authorities || [];
    if (UNRESOLVABLE_RCODES.has(result?.header?.rcode)) return { answers: null, cacheHit: false, rcode: result.header.rcode, authorities };

    if (answers.length > 0) {
      await cache.set(domain, typeNum, answers).catch(() => {});
    }
    return { answers, cacheHit: false, authorities };
  } catch {
    // Transport failure (timeout, every configured upstream unreachable) —
    // same "doesn't resolve" treatment as an explicit NXDOMAIN/SERVFAIL.
    return { answers: null, cacheHit: false, rcode: Packet.RCODE.SERVFAIL };
  }
}

/**
 * Forward to a forwarding zone's own DNS servers, in order.
 * Bypasses the normal upstream and the cache — AD DNS changes frequently and
 * caching internal zones would cause stale records.
 * The real "no such name" or failure is passed on: an empty success would stop
 * devices from trying their other DNS server.
 */
async function forwardToSpecific(domain, typeNum, servers) {
  try {
    const result = await upstream.ask([].concat(servers), domain, typeNum, { nextOnRefusal: true });
    return { answers: result.answers || [], authorities: result.authorities || [], rcode: result.header?.rcode };
  } catch {
    return { answers: [], rcode: Packet.RCODE.SERVFAIL };
  }
}

async function buildResponse(request, result) {
  const response = Packet.createResponseFromRequest(request);
  const [question] = request.questions;

  if (result.action === 'blocked') {
    // block_page_ip/block_page_ipv6 are DB-backed (Settings -> DNS &
    // Retention), live-read here the same way the rest of policyCache.js
    // works — config.js's env values are just the fallback for a fresh
    // install where nobody's touched that page yet.
    const settings = await policyCache.getDnsEngineSettings();

    // Match the sinkhole record type to the question type — previously this
    // always pushed an A record regardless of whether the question was A or
    // AAAA, which for an AAAA query meant a type-mismatched answer (not a
    // real NXDOMAIN, but no valid AAAA record either — most clients would
    // just treat it as "no IPv6 address" and fall back to the, correctly
    // sinkholed, A record). Same safe outcome either way, but worth doing
    // properly now that there's an actual AAAA sinkhole to push.
    if (question?.type === Packet.TYPE.AAAA) {
      if (settings.blockPageIpv6) {
        response.answers.push({
          name:    question.name,
          type:    Packet.TYPE.AAAA,
          class:   Packet.CLASS.IN,
          ttl:     5,
          address: settings.blockPageIpv6,
        });
      } else {
        response.header.rcode = Packet.RCODE.NXDOMAIN;
      }
    } else if (question && settings.blockPageIp) {
      response.answers.push({
        name:    question.name,
        type:    Packet.TYPE.A,
        class:   Packet.CLASS.IN,
        ttl:     5,
        address: settings.blockPageIp,
      });
    } else {
      response.header.rcode = Packet.RCODE.NXDOMAIN;
    }
  } else {
    response.answers = result.answers || [];
    response.authorities = result.authorities || [];
    // Set during passive mode, where the block page would otherwise go, and
    // for forwarding zones: the real "no such name" answer.
    if (result.rcode) response.header.rcode = result.rcode;
  }

  return response;
}

module.exports = { resolveQuery, buildResponse };
