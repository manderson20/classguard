// Small IPv4 helpers. Addresses are plain numbers in between.
const PATTERN = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

const isIp     = (text) => PATTERN.test(String(text));
const toNumber = (ip) => String(ip).split('.').reduce((n, part) => n * 256 + Number(part), 0);
const toIp     = (n) => [24, 16, 8, 0].map(bits => Math.floor(n / 2 ** bits) % 256).join('.');

// '255.255.252.0' → 22, or null if it isn't a mask
function prefixOf(mask) {
  if (!isIp(mask)) return null;
  const bits = toNumber(mask).toString(2).padStart(32, '0');
  return /^1*0*$/.test(bits) ? bits.replace(/0/g, '').length : null;
}

// '10.0.0.0/22' → { first, last }
function rangeOf(cidr) {
  const [ip, prefix] = String(cidr).split('/');
  const size  = 2 ** (32 - Number(prefix ?? 32));
  const first = Math.floor(toNumber(ip) / size) * size;
  return { first, last: first + size - 1 };
}

// '10.0.0.5-10.0.0.9' or '10.0.0.5' → { first, last }, or null
function parseRange(text) {
  const [a, b = a] = String(text).split('-').map(s => s.trim());
  if (!isIp(a) || !isIp(b) || toNumber(a) > toNumber(b)) return null;
  return { first: toNumber(a), last: toNumber(b) };
}

const writeRange = ({ first, last }) => (first === last ? toIp(first) : `${toIp(first)}-${toIp(last)}`);

// The parts of a pool that are left without the excluded ranges.
function without(pool, excluded) {
  let parts = [pool];
  for (const e of excluded) {
    parts = parts.flatMap(p => (e.last < p.first || e.first > p.last ? [p] : [
      { first: p.first, last: e.first - 1 }, { first: e.last + 1, last: p.last },
    ].filter(x => x.first <= x.last)));
  }
  return parts;
}

module.exports = { isIp, toNumber, toIp, prefixOf, rangeOf, parseRange, writeRange, without };
