// Reads the title and description of a site's home page, to suggest a category.
//
// The addresses come from an uploaded file, so this must never become a way to
// reach the school's own network: every address, including each redirect, has
// to resolve to a public IP, and the connection is made to exactly the IP that
// was checked. Nothing on the page is run, and nothing is saved.
const dns   = require('dns');
const net   = require('net');
const http  = require('http');
const https = require('https');
const zlib  = require('zlib');
const { suggestFromPage, normalizeSite } = require('./siteSuggest');
const { CAUTION, LEARNING, ADULT_RATING } = require('../data/siteSignals');

const MAX_BYTES     = 200 * 1024;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS    = 8000;

const notPublic = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) notPublic.addSubnet(ip, bits, 'ipv4');

function isPublicIp(ip) {
  if (net.isIPv4(ip)) return !notPublic.check(ip, 'ipv4');
  // Global unicast is 2000::/3. Leave out documentation, Teredo and 6to4,
  // which can carry a private IPv4 address inside.
  return net.isIPv6(ip) && /^[23][0-9a-f]{3}:/i.test(ip) && !/^(2001:0?db8:|2001:0{0,4}:|2002:)/i.test(ip);
}

// c-ares rather than dns.lookup: getaddrinfo shares a small thread pool with
// the database connections, and a batch of slow names would starve them.
const resolver = new dns.promises.Resolver({ timeout: 2000, tries: 2 });
async function resolvePublic(hostname, dnsClient = resolver) {
  const v4 = await dnsClient.resolve4(hostname).catch(() => []);
  const ips = v4.length ? v4 : await dnsClient.resolve6(hostname).catch(() => []);
  if (!ips.length) throw new Error('Site not found');
  // All of them: a name that mixes public and private answers is not trusted.
  if (!ips.every(isPublicIp)) throw new Error('Not a public address');
  return ips[0];
}

function request(url, ip, signal) {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const family = net.isIP(ip);
    const req = mod.get(url, {
      agent: false, signal,
      lookup: (_h, opts, cb) => (opts.all ? cb(null, [{ address: ip, family }]) : cb(null, ip, family)),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ClassGuard site lookup)', Accept: 'text/html', 'Accept-Encoding': 'identity' },
    }, resolve);
    req.on('error', reject);
  });
}

function readBody(res) {
  return new Promise((resolve) => {
    const encoding = res.headers['content-encoding'];
    const unzip = { gzip: zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress }[encoding];
    const stream = unzip ? res.pipe(unzip()) : res;
    const chunks = [];
    let size = 0;
    const done = () => { res.destroy(); resolve(Buffer.concat(chunks).toString('utf8')); };
    stream.on('data', c => { chunks.push(c); size += c.length; if (size >= MAX_BYTES) done(); });
    stream.on('end', done);
    stream.on('error', done);
    res.on('error', done);
    // A connection dropped partway: use what arrived. A complete response also
    // closes, but its last part may still be unzipping.
    res.on('close', () => { if (!res.complete) done(); });
  });
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
const clean = s => (s || '').replace(/&(#39|[a-z]+);/gi, (m, e) => ENTITIES[e.toLowerCase()] ?? ' ').replace(/\s+/g, ' ').trim().slice(0, 1000);

function readHead(html) {
  const title = clean(html.match(/<title[^>]{0,200}>([^<]{0,500})/i)?.[1]);
  const parts = [];
  let labelled = false;
  for (const [tag] of html.matchAll(/<meta\s[^>]{0,3000}>/gi)) {
    if (/name\s*=\s*["']?rating["'\s]/i.test(tag) && ADULT_RATING.test(tag.match(/content\s*=\s*["']?([^"'\s>]+)/i)?.[1] || '')) labelled = true;
    if (!/(name|property)\s*=\s*["']?(description|keywords|og:title|og:description|og:site_name)["'\s]/i.test(tag)) continue;
    parts.push(clean(tag.match(/content\s*=\s*"([^"]*)"/i)?.[1] ?? tag.match(/content\s*=\s*'([^']*)'/i)?.[1]));
  }
  return { title, description: parts.join(' ').slice(0, 3000), ...(labelled && { labelled }) };
}

async function fetchHead(host, { resolve = resolvePublic, get = request } = {}) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = new URL(`https://${host}/`);
  let triedHttp = false;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!/^https?:$/.test(url.protocol) || url.port || normalizeSite(url.hostname).reason) throw new Error('Unusual redirect');
    const ip = await resolve(url.hostname);
    signal.throwIfAborted();
    let res;
    try {
      res = await get(url, ip, signal);
    } catch (err) {
      // Only the first try falls back to plain http, for old sites.
      if (hop === 0 && !triedHttp && !signal.aborted) { triedHttp = true; url = new URL(`http://${host}/`); hop--; continue; }
      throw err;
    }
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.destroy();
      url = new URL(res.headers.location, url);
      continue;
    }
    if (!/html/i.test(res.headers['content-type'] || '')) { res.destroy(); throw new Error('Not a web page'); }
    return { ...readHead(await readBody(res)), status: res.statusCode };
  }
  throw new Error('Too many redirects');
}

// Never throws: { host, title, slug, why, sure, score } or { host, note }.
// labelled: the site calls itself adult. caution and learning: its wording is
// typical of news, help or learning sites, which mention these subjects too.
async function lookupSite(host, options) {
  try {
    const page = await fetchHead(host, options);
    if (page.status >= 400 || /just a moment|attention required|access denied|are you a robot/i.test(page.title)) {
      return { host, note: 'The site didn’t show its home page' };
    }
    if (/domain (name )?(is |may be )?(for sale|parked)|buy this domain|parked domain/i.test(`${page.title} ${page.description}`)) {
      return { host, note: 'Address is parked or for sale' };
    }
    const found = page.labelled
      ? { slug: 'adult', why: 'The site labels itself as adult', sure: true, labelled: true }
      : suggestFromPage(page);
    const text = `${page.title} ${page.description}`;
    const about = { ...(CAUTION.test(text) && { caution: true }), ...(LEARNING.test(text) && { learning: true }) };
    // The title helps a person decide, but adult and shock sites' titles don't belong on screen.
    const hide = found && ['adult', 'violence'].includes(found.slug);
    return { host, title: hide ? '' : page.title.slice(0, 120), ...about, ...(found || { note: 'Nothing on the home page fits a category' }) };
  } catch (err) {
    const known = ['Site not found', 'Not a public address', 'Not a web page', 'Unusual redirect', 'Too many redirects'];
    return { host, note: known.includes(err.message) ? err.message : 'Site didn’t answer' };
  }
}

module.exports = { lookupSite, fetchHead, readHead, resolvePublic, isPublicIp };
