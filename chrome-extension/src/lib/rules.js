// Manages chrome.declarativeNetRequest dynamic rules based on the active policy.
//
// Blocking architecture:
//   • DNS engine  — handles bulk blocklist (400K+ domains) at network level
//   • siteLists.js — asks the server about those lists, also away from school
//   • Extension   — enforces lesson whitelists, penalty box, and per-policy custom rules
//
// Rule ID ranges:
//   1     — catch-all block/redirect (lesson / penalty_box / lockdown modes, allow-only policies)
//   2     — catch-all block for non-main-frame resources
//   3     — allow the extension's own requests (every mode)
//   10–9  — reserved
//   100+  — per-domain block rules (the school's deny list, batched 100/rule)
//   2000+ — per-domain allow rules (the policy's, or a lesson's list; 2001: what
//           the school always allows, during a lesson; 2020+: policies that
//           inherit by level, see siteRules())
//   3900+ — sites a teacher blocks for one class
//   2010–2018 — lockdown mode: the test's own addresses, and what its pages load
//           plus a fixed Google support-domain allow for sub-resources only
//   3000  — YouTube-Restrict header injection
//   3001–3009 — SafeSearch and Google AI/Lens controls (see googleSearch.js)
//   3010  — which Google accounts can sign in (see googleAccounts.js)
//   3100+ — videos in the ClassPulse lesson that is open (see pulseVideoRules())
//   4000+ — per-pattern URL-path rules (e.g. GoGuardian import) — one rule
//           per pattern since urlFilter has no multi-pattern batching
//   20000 — override codes, below what a teacher blocks for the class (kept clear of the 4000+ range)

import { buildSearchRules, SEARCH_RULE_PRIORITY } from './googleSearch.js';
import { buildAccountRules } from './googleAccounts.js';
import { getServerUrl } from './api.js';
import { blockedSites } from './siteLists.js';

const ALL_RESOURCE_TYPES = [
  'main_frame', 'sub_frame', 'script', 'stylesheet',
  'image', 'font', 'xmlhttprequest', 'media', 'websocket', 'other',
  'object', 'ping', 'webtransport',
];
const PAGE_TYPES    = ['main_frame'];
const SUB_TYPES     = ALL_RESOURCE_TYPES.filter(t => t !== 'main_frame');

const BLOCK_ALL_MAIN   = 1;
const BLOCK_ALL_SUB    = 2;
const ALLOW_SELF       = 3;
const YT_RESTRICT_RULE = 3000;   // YouTube-Restrict header injection

// A Chrome extension can only filter network requests — it has no concept
// of "this is the same test" beyond the URL itself, so the test page's own
// dependencies (icons, fonts, the embedded Google sign-in widget) need an
// explicit allow. Sub-resources only, never main_frame, so this can't be
// used to navigate the locked tab itself somewhere else.
const LOCKDOWN_SUPPORT_DOMAINS = [
  'www.gstatic.com', 'fonts.gstatic.com', 'fonts.googleapis.com',
  'ssl.gstatic.com', 'accounts.google.com', 'apis.google.com', 'www.google.com',
];

// Which addresses are part of the test. Viewing and submitting sit next to each
// other (.../viewform and .../formResponse), so the folder of the test's page is
// allowed. A Google Form also gets the same form for a second Google account
// (/u/1/). An address without a folder is matched as it is.
const GOOGLE_FORM = /^https:\/\/docs\.google\.com\/(?:a\/[^/]+\/)?forms\/(?:u\/\d+\/)?d\/((?:e\/)?[\w-]+)(?:\/|$)/;
const ANY_FORM    = '(?:e/)?[\\w-]+';
const formFilter  = (id) => ({ regexFilter: `^https://docs\\.google\\.com/(?:a/[^/]+/)?forms/(?:u/[0-9]+/)?d/${id}/` });

function testFilter(address) {
  const form = GOOGLE_FORM.exec(address);
  if (form) return formFilter(form[1]);
  try {
    const u = new URL(address);
    // Google's short links lead to a form. Which one isn't known if the link
    // couldn't be followed (followTest in testAddress.js).
    if (u.hostname === 'forms.gle') return { urlFilter: `|${u.origin}${u.pathname}` };
    const lastSlash = u.pathname.lastIndexOf('/');
    if (lastSlash > 0) return { urlFilter: `|${u.origin}${u.pathname.slice(0, lastSlash + 1)}` };
  } catch { /* not an address: matches nothing else */ }
  return { urlFilter: `|${address}` };
}

const hostnameOf = (address) => { try { return new URL(address).hostname; } catch { return null; } };

// Build a redirect rule for main_frame to the blocked page. The blocked address
// goes after the #, so the page can name the right site. \0 is what the
// regexFilter matched.
const ANY_ADDRESS = '^https?://.*';
function redirectRule(id, condition, reason, priority = 1) {
  return {
    id,
    priority,
    action: {
      type:     'redirect',
      redirect: { regexSubstitution: `chrome-extension://${chrome.runtime.id}/blocked.html?reason=${reason}#\\0` },
    },
    condition: { regexFilter: ANY_ADDRESS, ...condition, resourceTypes: PAGE_TYPES },
  };
}

function blockRule(id, condition) {
  return {
    id,
    priority: 1,
    action: { type: 'block' },
    condition: { ...condition, resourceTypes: SUB_TYPES },
  };
}

function allowRule(id, domains) {
  return {
    id,
    priority: 10,
    action: { type: 'allow' },
    condition: { requestDomains: domains, resourceTypes: ALL_RESOURCE_TYPES },
  };
}

// Blocks sites with their subdomains: pages get the blocked page, parts of other
// pages just don't load. Two rules for each hundred sites, numbered from id.
// `except`: sites under those that open anyway.
function denyRules(id, domains, priority, reason = 'policy', except = []) {
  const but = except.length ? { excludedRequestDomains: except } : {};
  return chunk(domains, 100).flatMap((batch, i) => [redirectRule(id + i * 2, { requestDomains: batch, ...but }, reason, priority), {
    id:        id + i * 2 + 1,
    priority,
    action:    { type: 'block' },
    condition: { requestDomains: batch, ...but, resourceTypes: SUB_TYPES },
  }]);
}

// Policies that inherit by level (policy.closest): the most exact address wins,
// and blocked wins when both lists have the same one. Chrome goes by priority, so
// each address gets a higher one than the address it is under. The server follows
// the same order in backend/src/services/siteRules.js.
function siteRules(allow, deny, lowest, highest) {
  const blocked = new Map([...allow.map(d => [d, false]), ...deny.map(d => [d, true])]);
  const priorities = new Map();
  const above = host => {
    for (let dot = host.indexOf('.'); dot > 0; dot = host.indexOf('.', dot + 1)) {
      if (blocked.has(host.slice(dot + 1))) return host.slice(dot + 1);
    }
    return null;
  };
  const priorityOf = host => {
    if (!priorities.has(host)) {
      const parent = above(host);
      const isBlocked = blocked.get(host);
      priorities.set(host, parent === null ? lowest + (isBlocked ? 0 : 1)
        : blocked.get(parent) === isBlocked ? priorityOf(parent) : Math.min(highest, priorityOf(parent) + 1));
    }
    return priorities.get(host);
  };
  const groups = new Map();
  for (const [host, isBlocked] of blocked) {
    const key = `${priorityOf(host)} ${isBlocked}`;
    if (!groups.has(key)) groups.set(key, { priority: priorityOf(host), isBlocked, hosts: [] });
    groups.get(key).hosts.push(host);
  }
  const rules = [];
  let denyId = 110, allowId = 2020;
  for (const { priority, isBlocked, hosts } of groups.values()) {
    if (isBlocked) {
      const batch = denyRules(denyId, hosts, priority);
      denyId += batch.length;
      rules.push(...batch);
    } else rules.push({ ...allowRule(allowId++, hosts), priority });
  }
  return rules;
}

// One rule for each page address, two for a blocked one.
function urlRules(list = []) {
  const rules = [];
  let urlRuleId = 4000;
  for (const { pattern, rule_type, priority } of list) { // priority: see buildRules()
    if (rule_type === 'deny') {
      rules.push({
        id:        urlRuleId++,
        priority:  priority || 15,
        action:    { type: 'redirect', redirect: { extensionPath: '/blocked.html?reason=policy' } },
        condition: { urlFilter: pattern, resourceTypes: PAGE_TYPES },
      });
      rules.push({
        id:        urlRuleId++,
        priority:  priority || 15,
        action:    { type: 'block' },
        condition: { urlFilter: pattern, resourceTypes: SUB_TYPES },
      });
    } else {
      rules.push({
        id:        urlRuleId++,
        priority:  priority || 16,
        action:    { type: 'allow' },
        condition: { urlFilter: pattern, resourceTypes: ALL_RESOURCE_TYPES },
      });
    }
  }
  return rules;
}

// Videos in the ClassPulse lesson that the class has open, which the class itself may
// block or not list. Only inside ClassGuard's page: a student can't open the website,
// or another video. The server leaves out what the school blocks (applyPulse() in
// policyResolver.js), apart from single videos and pages, which are checked here.
const PLAYERS = {
  youtube: { host: 'www.youtube-nocookie.com', path: '/embed/', script: 'www.youtube.com',
    parts: ['youtube-nocookie.com', 'youtube.com', 'googlevideo.com', 'ytimg.com', 'ggpht.com', 'gstatic.com', 'googleapis.com'] },
  vimeo: { host: 'player.vimeo.com', path: '/video/', parts: ['vimeo.com', 'vimeocdn.com', 'akamaized.net'] },
};
function pulseVideoRules(policy, serverHost) {
  if (!serverHost || !['standard', 'open', 'lesson'].includes(policy.mode || 'standard')) return [];
  const denied = (policy.resolvedUrlRules || []).filter(r => r.rule_type === 'deny').map(r => r.pattern.replace(/^\|\|?|[*^|]+$/g, '').replace(/^(https?:)?\/\//, ''));
  const videos = (policy.pulseVideos || []).filter(v => PLAYERS[v.kind] && /^[\w-]+$/.test(v.id) && !(v.kind === 'youtube' && policy.youtubeBlockVideos?.includes(v.id))
    && !denied.some(d => d && `${PLAYERS[v.kind].host}${PLAYERS[v.kind].path}${v.id}`.includes(d))).slice(0, 50);
  const priority = policy.mode === 'lesson' ? 10 : 17; // as what the teacher lists, or blocks
  const rule = (id, condition) => ({ id, priority, action: { type: 'allow' }, condition });
  return [
    ...videos.map((v, i) => rule(3110 + i, { urlFilter: `||${PLAYERS[v.kind].host}${PLAYERS[v.kind].path}${v.id}`, initiatorDomains: [serverHost], resourceTypes: ['sub_frame'] })),
    ...[...new Set(videos.map(v => v.kind))].flatMap((kind, i) => {
      const { host, parts, script } = PLAYERS[kind];
      return [rule(3100 + i * 2, { requestDomains: parts, initiatorDomains: [host], resourceTypes: SUB_TYPES.filter(t => t !== 'sub_frame') }),
        ...(script ? [rule(3101 + i * 2, { requestDomains: [script], initiatorDomains: [serverHost], resourceTypes: ['script'] })] : [])];
    }),
  ];
}

async function ownHost() {
  try { return new URL(await getServerUrl()).hostname; } catch { return null; }
}

// The rules Chrome has now. Kept, because every page that opens is checked (openPages.js).
let applied = null;
export const currentRules = async () => (applied ??= await chrome.declarativeNetRequest.getDynamicRules());

// One at a time: each change replaces the rules it found, so two at once clash.
let lastChange = Promise.resolve();
export function enforcePolicy(policy) {
  lastChange = lastChange.catch(() => {}).then(() => applyPolicy(policy)).finally(() => { applied = null; });
  return lastChange;
}

async function applyPolicy(policy) {
  if (!policy) {
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    if (existing.length > 0) {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: existing.map(r => r.id),
        addRules: [],
      });
    }
    return;
  }

  // Read active (non-expired) override domains and clean up stale ones
  const { cg_overrides = [] } = await chrome.storage.local.get('cg_overrides');
  const now = Date.now();
  const activeOverrides = cg_overrides.filter(o => new Date(o.expires_at).getTime() > now);
  if (activeOverrides.length !== cg_overrides.length) {
    await chrome.storage.local.set({ cg_overrides: activeOverrides });
  }

  // Sites on the downloaded lists that this student already tried to open
  const { school, teacher } = await blockedSites(policy);
  const full = {
    ...policy,
    resolvedDenyDomains: [...new Set([...(policy.resolvedDenyDomains || []), ...school])],
    lessonDenyDomains:   [...new Set([...(policy.lessonDenyDomains || []), ...teacher])],
  };
  const newRules = buildRules(full, activeOverrides.map(o => o.domain), await ownHost());
  const existing = await chrome.declarativeNetRequest.getDynamicRules();

  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: existing.map(r => r.id),
      addRules:      newRules,
    });
  } catch (err) {
    // The backend validates policy_url_rules patterns before they're saved,
    // but if one ever slips through (or DNR rejects something else about
    // this batch), updateDynamicRules() throws and rejects the *entire*
    // batch — silently dropping every block/allow rule for this device, not
    // just the bad one. Retry without the URL-path rules (id 4000-19999,
    // see the range map above) so domain/category/lesson/penalty
    // enforcement still applies; losing one extension-only rule is far
    // better than losing all of them.
    console.error('[rules] updateDynamicRules failed, retrying without URL-path rules:', err);
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: existing.map(r => r.id),
      addRules:      newRules.filter(r => r.id < 4000 || r.id >= 20000),
    });
  }
}

// With policies that inherit by level, the server numbers the page addresses so
// that the closest level wins (pagePriority() in backend/src/services/policyLevels.js).
// That takes more room than there is between 12 and 16, so every other priority
// counts a hundredfold.
export function buildRules(policy, overrideDomains = [], serverHost = null) {
  const rules = listRules(policy, overrideDomains, serverHost);
  return policy.closest ? rules.map(r => (r.priority >= 1000 ? r : { ...r, priority: r.priority * 100 })) : rules;
}

function listRules(policy, overrideDomains, serverHost) {
  const rules = [];

  // Chrome applies these rules to the extension's own requests too, so the
  // block-everything modes below also cut it off from the ClassGuard server:
  // the device then never heard that the lesson had ended. Matches only
  // requests the extension itself makes, never a page the student opens.
  rules.push({
    id:        ALLOW_SELF,
    priority:  100,
    action:    { type: 'allow' },
    condition: { initiatorDomains: [chrome.runtime.id], resourceTypes: SUB_TYPES },
  });

  const { mode = 'standard', resolvedAllowDomains = [], resolvedDenyDomains = [] } = policy;

  if (mode === 'lockdown') {
    // Single-URL test lock: block everything, then allow only the test
    // page's own prefix (main_frame + sub-resources) plus a fixed set of
    // Google support domains for sub-resources. This is a SOFT lock — DNR
    // has no concept of tabs/windows, so escape-prevention (new tab/window,
    // tab switching, focus loss) is handled separately in the service
    // worker, not here.
    rules.push(redirectRule(BLOCK_ALL_MAIN, {}, 'lockdown'));
    rules.push(blockRule(BLOCK_ALL_SUB,     { urlFilter: '|http' }));

    const targetUrl = policy.lockdownTargetUrl;
    if (targetUrl) {
      // lockdownFinalUrl is where a short link or a redirect ends (testAddress.js).
      // Chrome opens http:// addresses as https:// where it can.
      const secure    = targetUrl.replace(/^http:/i, 'https:');
      const addresses = [...new Set([targetUrl, secure, policy.lockdownFinalUrl].filter(Boolean))];
      const filters   = addresses.map(testFilter);
      if (hostnameOf(targetUrl) === 'forms.gle' && !GOOGLE_FORM.test(policy.lockdownFinalUrl || '')) filters.push(formFilter(ANY_FORM));
      filters.forEach((filter, i) => rules.push({
        id:        2010 + i,
        priority:  10,
        action:    { type: 'allow' },
        condition: { ...filter, resourceTypes: ALL_RESOURCE_TYPES },
      }));
      // What the test page itself loads: its scripts, and pictures in the
      // questions, which come from other addresses. Not pages in a frame.
      const hosts = [...new Set([...addresses, ...(filters.length > addresses.length ? ['https://docs.google.com/'] : [])].map(hostnameOf).filter(Boolean))];
      if (hosts.length) rules.push({
        id:        2016,
        priority:  10,
        action:    { type: 'allow' },
        condition: { initiatorDomains: hosts, resourceTypes: SUB_TYPES.filter(t => t !== 'sub_frame' && t !== 'object') },
      });
      rules.push({
        id:        2017,
        priority:  10,
        action:    { type: 'allow' },
        condition: { requestDomains: LOCKDOWN_SUPPORT_DOMAINS, resourceTypes: SUB_TYPES },
      });
      // A form can ask who is taking it.
      rules.push({
        id:        2018,
        priority:  10,
        action:    { type: 'allow' },
        condition: { requestDomains: ['accounts.google.com'], resourceTypes: PAGE_TYPES },
      });
    }

  } else if (mode === 'lesson') {
    // Whitelist mode: block everything, then allow specific domains
    rules.push(redirectRule(BLOCK_ALL_MAIN, {}, 'lesson'));
    rules.push(blockRule(BLOCK_ALL_SUB,     { urlFilter: '|http' }));

    if (resolvedAllowDomains.length > 0) {
      rules.push(allowRule(2000, resolvedAllowDomains));
    }
    // The school's blocks win over the teacher's list: its blocked sites and
    // pages, then what the school itself always allows. Sites on the teacher's
    // list that the school blocks some other way are left out by the server,
    // and get the school's message (above 1, so more exact rules still win).
    const { lessonSchoolBlocked = [], schoolAllowDomains = [] } = policy;
    if (lessonSchoolBlocked.length) rules.push(...denyRules(100, lessonSchoolBlocked, 2));
    if (policy.closest) rules.push(...siteRules(schoolAllowDomains, resolvedDenyDomains, 11, 18));
    else {
      rules.push(...denyRules(110, resolvedDenyDomains, 12));
      if (schoolAllowDomains.length) rules.push({ ...allowRule(2001, schoolAllowDomains), priority: 13 });
    }
    rules.push(...urlRules(policy.resolvedUrlRules).filter(r => r.action.type !== 'allow').map(r => ({ ...r, priority: 19 })));

  } else if (mode === 'penalty_box') {
    // Block all, allow Google sign-in endpoints so the student can still
    // authenticate, plus any site an admin approved for this restriction
    // ("Allow site…" in Penalty Box, carried as penaltyAllowDomains). The
    // policy's other allow-list domains deliberately stay blocked here.
    rules.push(redirectRule(BLOCK_ALL_MAIN, {}, 'penalty'));
    rules.push(blockRule(BLOCK_ALL_SUB,     { urlFilter: '|http' }));
    const penaltyAllow = Array.isArray(policy.penaltyAllowDomains) ? policy.penaltyAllowDomains : [];
    rules.push(allowRule(2000, ['accounts.google.com', 'oauth2.googleapis.com', ...penaltyAllow]));

  } else {
    // Standard mode: block only the custom deny list; allow list takes priority
    if (!policy.closest) rules.push(...denyRules(100, resolvedDenyDomains, 5));

    // Sites a teacher blocks for this class, whatever the school allows
    rules.push(...denyRules(3900, policy.lessonDenyDomains || [], 17, 'lesson', policy.lessonAllowDomains));

    // "Block by default": only the allow list opens. Frames too, or an allowed
    // page could show any other site. Scripts, pictures and the rest of an
    // allowed page still load from wherever it keeps them.
    const allowOnly = mode === 'standard' && policy.defaultAction === 'block';
    if (allowOnly) {
      rules.push(redirectRule(BLOCK_ALL_MAIN, {}, 'policy'));
      rules.push({
        id:        BLOCK_ALL_SUB,
        priority:  1,
        action:    { type: 'block' },
        condition: { urlFilter: '|http', resourceTypes: ['sub_frame', 'object'] },
      });
    }

    // Explicit allow rules override any block
    const allowDomains = allowOnly && serverHost ? [...resolvedAllowDomains, serverHost] : resolvedAllowDomains;
    if (policy.closest) rules.push(...siteRules(allowDomains, resolvedDenyDomains, 5, 12));
    else if (allowDomains.length > 0) {
      rules.push(allowRule(2000, allowDomains));
    }

    // URL-path rules (e.g. imported from GoGuardian) — these are MORE
    // specific than a domain-level rule, so they outrank domain-allow: a
    // path denied here still blocks even under an otherwise-allowed domain
    // (e.g. allow youtube.com generally, but block one specific video URL).
    // declarativeNetRequest has no batched multi-pattern condition like
    // requestDomains, so this is one rule per pattern.
    rules.push(...urlRules(policy?.resolvedUrlRules));

    // Direct-IP browsing — optional, per-policy. A navigation straight to a
    // literal IP never goes through DNS, so dns-engine can't see or block
    // it; this is the one case the extension has to enforce entirely on
    // its own. Reserved IDs 10-13 (see file header) — well clear of every
    // other range.
    if (policy?.block_direct_ip === true || allowOnly) {
      // Private/loopback/link-local ranges are never circumvention attempts
      // (the school's own printers, internal apps, this box itself) — allow
      // them outright, at a priority that beats the block rules below. DNR's
      // regex engine (RE2) has no lookaround, so this can't be one regex
      // with a negative lookahead; it has to be a separate, higher-priority
      // allow rule instead.
      rules.push({
        id:        10,
        priority:  19,
        action:    { type: 'allow' },
        condition: {
          regexFilter:   '^https?://(10\\.|127\\.|192\\.168\\.|169\\.254\\.|172\\.(1[6-9]|2[0-9]|3[01])\\.)',
          resourceTypes: ALL_RESOURCE_TYPES,
        },
      });
      rules.push({
        id:        11,
        priority:  19,
        action:    { type: 'allow' },
        condition: {
          regexFilter:   '^https?://\\[(fc[0-9a-f]{2}|fd[0-9a-f]{2}|fe[89ab][0-9a-f]|::1)',
          resourceTypes: ALL_RESOURCE_TYPES,
        },
      });

    }
    if (policy?.block_direct_ip === true) {
      const directIpPattern =
        '^https?://(\\d{1,3}\\.){3}\\d{1,3}([:/]|$)|^https?://\\[[0-9a-fA-F:]+\\]';
      rules.push(redirectRule(12, { regexFilter: directIpPattern }, 'direct-ip', 5));
      rules.push({
        id:        13,
        priority:  5,
        action:    { type: 'block' },
        condition: { regexFilter: directIpPattern, resourceTypes: SUB_TYPES },
      });
    }
  }

  // Override codes — bypass the policy's blocks, not what the teacher blocks for
  // the class going on (17).
  // Not a lesson, the Penalty Box or a locked test, the same as in DNS.
  // (id kept well clear of the 4000+ per-pattern URL-rule range above)
  if (mode === 'standard' && overrideDomains.length > 0) {
    rules.push({
      id:       20000,
      priority: 16,
      action:   { type: 'allow' },
      condition: { requestDomains: overrideDomains, resourceTypes: ALL_RESOURCE_TYPES },
    });
  }

  // YouTube Restricted Mode — injects YouTube-Restrict header on all youtube.com requests.
  // Works at the network layer for all resource types, including iframes and embeds.
  // The youtube_categories content script handles per-category and per-video blocking on top.
  const ytRestricted = policy?.youtube_restricted || 'off';
  if (ytRestricted !== 'off') {
    const value = ytRestricted === 'strict' ? 'Strict' : 'Moderate';
    rules.push({
      id:       YT_RESTRICT_RULE,
      // Chrome drops a header change when a higher-priority allow rule matches
      // the same request, so at priority 1 this silently stopped working
      // whenever youtube.com was on the allow list.
      priority: SEARCH_RULE_PRIORITY,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{
          header:    'YouTube-Restrict',
          operation: 'set',
          value,
        }],
      },
      condition: {
        urlFilter:     'youtube.com',
        resourceTypes: ALL_RESOURCE_TYPES,
      },
    });
  }

  rules.push(...pulseVideoRules(policy, serverHost));

  // Applies in every mode, lessons included.
  rules.push(...buildSearchRules(policy));
  rules.push(...buildAccountRules(policy));

  return rules;
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}
