// Signs of self-harm in what a student types or searches for. The rules come from
// the server (backend/src/services/concernRules.js) and are checked here, so that
// what doesn't match never leaves the device. cg_concern = { version, rules },
// gone while the school has this turned off.

// The same as normalize() on the server.
export const normalize = (text) => String(text || '').replace(/[‘’ʼ`´]/g, "'").replace(/[“”]/g, '"').replace(/[\s\u200b\u200c\ufeff]+/g, ' ');

const AROUND = 160; // characters sent on either side of a match
const NEAR = 400;    // characters looked at on either side of what was typed
const ORDER = { background: 1, review: 2, urgent: 3 };

export function compile(saved) {
  return (saved?.rules || []).flatMap(({ id, level, patterns, only }) => patterns.flatMap((p) => {
    try { return [{ id, level, only, re: new RegExp(p, 'gi') }]; } catch { return []; }
  }));
}

// The passage to send, or null. changed: [from, to] in the normalized text; only
// a match that touches it counts, so text that was already there isn't checked.
export function findConcern(rules, text, source, changed = null) {
  let words = normalize(text);
  if (changed) { // only what is near it
    const from = Math.max(0, changed[0] - NEAR);
    words = words.slice(from, changed[1] + NEAR);
    changed = [changed[0] - from, changed[1] - from];
  }
  let best = null;
  for (const { id, level, only, re } of rules) {
    if (only && !only.includes(source)) continue;
    if (best && ORDER[level] <= ORDER[best.level]) continue;
    re.lastIndex = 0;
    for (let m = re.exec(words); m; m = re.exec(words)) {
      const end = m.index + m[0].length;
      if (!changed || (m.index < changed[1] && end > changed[0])) { best = { id, level, from: m.index, end }; break; }
      if (!m[0].length) re.lastIndex += 1;
    }
  }
  if (!best) return null;
  const from = best.from <= AROUND ? 0 : words.lastIndexOf(' ', best.from - AROUND) + 1;
  const until = words.indexOf(' ', best.end + AROUND);
  return { rule: best.id, level: best.level, text: words.slice(from, until < 0 ? undefined : until).trim().slice(0, 1000) };
}

// Where two texts differ, in the newer one. Null when nothing was added.
export function addedPart(before, after) {
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start < most && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < most - start && before.at(-1 - end) === after.at(-1 - end)) end += 1;
  return after.length - end > start ? [start, after.length - end] : null;
}

// What someone searched for, when this address is a search.
const SEARCHES = [
  [/(^|\.)google\.[a-z.]{2,6}$/, /^\/(search|webhp|images)?$/, 'q'],
  [/(^|\.)bing\.com$/, /^\/(images\/|videos\/|news\/)?search$/, 'q'],
  [/(^|\.)youtube\.com$/, /^\/results$/, 'search_query'],
  [/(^|\.)duckduckgo\.com$/, /^\/(html\/?|lite\/?)?$/, 'q'],
  [/(^|\.)search\.yahoo\.com$/, /^\/search/, 'p'],
  [/^search\.brave\.com$/, /^\/(search|images|videos|news)$/, 'q'],
  [/(^|\.)ecosia\.org$/, /^\/(search|images|videos|news)$/, 'q'],
  [/(^|\.)startpage\.com$/, /^\/(do|sp)\/search$/, 'query'],
  [/(^|\.)reddit\.com$/, /\/search\/?$/, 'q'],
  [/(^|\.)tiktok\.com$/, /^\/search/, 'q'],
  [/(^|\.)pinterest\.com$/, /^\/search\/pins\/?$/, 'q'],
  [/(^|\.)wikipedia\.org$/, /^\/w\/index\.php$/, 'search'],
];
export function searchIn(address) {
  let url;
  try { url = new URL(address); } catch { return null; }
  const site = SEARCHES.find(([host, path]) => host.test(url.hostname) && path.test(url.pathname));
  return site && url.searchParams.get(site[2])?.trim().slice(0, 1000) || null;
}
