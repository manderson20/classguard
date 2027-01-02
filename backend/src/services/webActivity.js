// The sites, searches and videos that most students used, by school.
//
// Never about one student: an item is only listed when at least FEWEST different
// students used it. What fewer used is counted together, without saying what it was.
// The rule is part of the query, so the page, the files and the cache can't pass it by.
const { query } = require('../db');
const redis = require('../redis');
const { peopleIn } = require('./places');
const { dayEdge } = require('./schoolTime');
const { oldestDay } = require('./historyRetention');

const FEWEST = 5;
const LISTED = 100;
const MAX_DAYS = 366;
const CACHE_SECONDS = 600;

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

const hostOf = address => `lower(split_part(split_part(${address}, '@', -1), ':', 1))`;
const HOST = hostOf("split_part(h.url, '/', 3)");
const PATH = "split_part(split_part(regexp_replace(h.url, '^[a-z]+://[^/?#]*', ''), '?', 1), '#', 1)";
const param = name => `substring(split_part(h.url, '#', 1) from '[?&]${name}=([^&]*)')`;

// Where a search is in the address. The same list as SEARCHES in
// chrome-extension/src/lib/concernCheck.js.
const SEARCHES = [
  ['Google',     '(^|\\.)google\\.[a-z.]{2,6}$',   '^/(search|webhp|images)?$',            'q'],
  ['Bing',       '(^|\\.)bing\\.com$',             '^/(images/|videos/|news/)?search$',    'q'],
  ['YouTube',    '(^|\\.)youtube\\.com$',          '^/results$',                           'search_query'],
  ['DuckDuckGo', '(^|\\.)duckduckgo\\.com$',       '^/(html/?|lite/?)?$',                  'q'],
  ['Yahoo',      '(^|\\.)search\\.yahoo\\.com$',   '^/search',                             'p'],
  ['Brave',      '^search\\.brave\\.com$',         '^/(search|images|videos|news)$',       'q'],
  ['Ecosia',     '(^|\\.)ecosia\\.org$',           '^/(search|images|videos|news)$',       'q'],
  ['Startpage',  '(^|\\.)startpage\\.com$',        '^/(do|sp)/search$',                    'query'],
  ['Reddit',     '(^|\\.)reddit\\.com$',           '/search/?$',                           'q'],
  ['TikTok',     '(^|\\.)tiktok\\.com$',           '^/search',                             'q'],
  ['Pinterest',  '(^|\\.)pinterest\\.com$',        '^/search/pins/?$',                     'q'],
  ['Wikipedia',  '(^|\\.)wikipedia\\.org$',        '^/w/index\\.php$',                     'search'],
];
const inSearch = (then) => `CASE ${SEARCHES.map(([name, host, path, q]) =>
  `WHEN ${HOST} ~ '${host}' AND ${PATH} ~ '${path}' THEN ${then(name, q)}`).join(' ')} END`;

const ID = '([A-Za-z0-9_-]{5,20})';
const VIDEO = `CASE
  WHEN ${HOST} ~ '(^|\\.)youtube\\.com$' AND ${PATH} = '/watch' THEN 'youtube:' || substring(${param('v')} from '^${ID}')
  WHEN ${HOST} ~ '(^|\\.)youtube\\.com$' THEN 'youtube:' || substring(${PATH} from '^/(?:shorts|live)/${ID}')
  WHEN ${HOST} = 'youtu.be' THEN 'youtube:' || substring(${PATH} from '^/${ID}')
  WHEN ${HOST} IN ('vimeo.com', 'www.vimeo.com') THEN 'vimeo:' || substring(${PATH} from '^/([0-9]{5,12})') END`;

// item: what is counted. extra: a second text that is kept beside it. only: a plain
// test on the address, about twenty times as fast as the patterns in item, which then
// see few rows. A month of a school can be millions of them.
const KINDS = {
  sites: { item: "split_part(h.url, '/', 3)", extra: 'NULL::text', only: 'true' },
  // Lower case, and one space for every + or %20, so that the same search counts once.
  searches: {
    item: `left(btrim(regexp_replace(lower(${inSearch((_, q) => param(q))}), '(\\+|%20|\\s)+', ' ', 'g')), 300)`,
    extra: inSearch(name => `'${name}'`), only: "(h.url LIKE '%q=%' OR h.url LIKE '%p=%' OR h.url LIKE '%query=%' OR h.url LIKE '%search=%')",
  },
  videos: { item: VIDEO, extra: "NULLIF(h.title, '')", only: "(h.url LIKE '%youtu%' OR h.url LIKE '%vimeo.com/%')" },
};

// Worked out once per site and student, not for every visit.
const SITE = `regexp_replace(split_part(${hostOf('item')}, '?', 1), '^www\\.', '')`;

const isDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);

// from and to: whole school days, both included.
async function period({ from, to }) {
  if (!isDay(from) || !isDay(to)) throw fail('Choose a start and an end date');
  if (from > to) throw fail('The start date is after the end date');
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 >= MAX_DAYS) throw fail('Choose a year at most');
  return { from, to, start: await dayEdge(from), end: await dayEdge(to, { end: true }) };
}

const decode = text => { try { return decodeURIComponent(text); } catch { return text; } };
function videoName(title) {
  const name = String(title || '').replace(/^\(\d+\+?\)\s*/, '').replace(/\s+(-|on)\s+(YouTube|Vimeo)$/i, '').trim();
  return /^(youtube|vimeo)?$/i.test(name) ? null : name;
}
function shown(kind, row) {
  const counts = { students: row.students, visits: row.visits, blocked: row.blocked };
  if (kind === 'sites') return { name: row.item, ...counts };
  if (kind === 'searches') return { name: decode(row.item), where: row.extras, ...counts };
  const [site, id] = row.item.split(':');
  const url = site === 'vimeo' ? `https://vimeo.com/${id}` : `https://www.youtube.com/watch?v=${id}`;
  return { name: videoName(row.extra) || url.replace(/^https:\/\/(www\.)?/, ''), url, ...counts };
}

// places: where a limited role reaches, or null for the whole district.
async function count(kind, p, { school, places }) {
  const { item, extra, only } = KINDS[kind];
  const values = [p.start, p.end, FEWEST, LISTED];
  const who = ["u.role = 'student'"];
  if (school) {
    values.push(school);
    who.push(`u.id IN (SELECT us.user_id FROM user_schools us JOIN schools s ON s.id = us.school_id AND s.is_active WHERE us.school_id = $${values.length}::uuid)`);
  }
  if (places) who.push(`u.id IN ${peopleIn(places, values)}`);
  const { rows: [r] } = await query(
    `WITH named AS MATERIALIZED (
       SELECT user_id, ${kind === 'sites' ? SITE : 'item'} AS item, extra, visits, blocked FROM (
         SELECT h.user_id, ${item} AS item, ${extra} AS extra, COUNT(*)::int AS visits, COUNT(*) FILTER (WHERE h.action = 'blocked')::int AS blocked
         FROM browser_history h
         WHERE h.visited_at >= $1 AND h.visited_at < $2 AND h.closed IS NOT TRUE AND h.url LIKE 'http%' AND ${only}
           AND h.user_id IN (SELECT u.id FROM users u WHERE ${who.join(' AND ')})
         GROUP BY 1, 2, 3) opened
       WHERE item <> ''
     ), items AS MATERIALIZED (
       SELECT item, COUNT(DISTINCT user_id)::int AS students, SUM(visits)::int AS visits, SUM(blocked)::int AS blocked FROM named GROUP BY item
     ), ranked AS (
       SELECT *, ROW_NUMBER() OVER (ORDER BY students DESC, visits DESC, item) AS a, ROW_NUMBER() OVER (ORDER BY visits DESC, students DESC, item) AS b
       FROM items WHERE students >= $3
     ), top AS MATERIALIZED (SELECT * FROM ranked WHERE a <= $4 OR b <= $4),
     more AS (
       SELECT n.item, array_agg(DISTINCT n.extra) AS extras,
              mode() WITHIN GROUP (ORDER BY n.extra) FILTER (WHERE n.extra !~* '^(\\(\\d+\\+?\\) )?(youtube|vimeo)$') AS extra
       FROM named n JOIN top USING (item) WHERE n.extra IS NOT NULL GROUP BY n.item
     )
     SELECT (SELECT COUNT(DISTINCT user_id)::int FROM named) AS students, (SELECT COALESCE(SUM(visits), 0)::int FROM items) AS visits,
            (SELECT COUNT(*)::int FROM items) AS different, (SELECT COUNT(*)::int FROM items WHERE students < $3) AS hidden,
            (SELECT COALESCE(json_agg(t ORDER BY t.a), '[]') FROM (SELECT top.*, more.extra, ${kind === 'searches' ? 'more.extras' : 'NULL AS extras'} FROM top LEFT JOIN more USING (item)) t) AS top`,
    values);
  // Totals of so few people would be about them.
  if (r.students < FEWEST) return { few: true, items: [] };
  return { few: false, students: r.students, visits: r.visits, different: r.different, hidden: r.hidden, items: r.top.map(row => shown(kind, row)) };
}

// When the kept history starts later than the period does, the moment it starts.
async function startsLater(p) {
  const day = await oldestDay('browser_history');
  if (!day || new Date(day.getTime() + 86_400_000) <= p.start) return null;
  // That day is a UTC one and can be empty, so look up the first visit itself. Only when the
  // question starts before the history does: with years of history this takes long.
  const { rows: [first] } = await query('SELECT visited_at AS at FROM browser_history WHERE visited_at >= $1 ORDER BY visited_at LIMIT 1', [day]);
  return first && first.at > p.start ? first.at : null;
}

// An answer is kept for ten minutes, and the same question twice at a time counts once.
const running = new Map();
async function top(kind, p, { school = null, places = null } = {}) {
  if (!Object.hasOwn(KINDS, kind)) throw fail('Unknown list');
  const key = `classguard:web-activity:${JSON.stringify([kind, p.start, p.end, school, places])}`;
  const kept = await redis.get(key).catch(() => null);
  if (kept) return JSON.parse(kept);
  if (!running.has(key)) {
    running.set(key, count(kind, p, { school, places })
      .then(async found => {
        await redis.set(key, JSON.stringify(found), 'EX', CACHE_SECONDS).catch(() => {});
        return found;
      })
      .finally(() => running.delete(key)));
  }
  return running.get(key);
}

module.exports = { FEWEST, LISTED, KINDS, period, startsLater, top };
