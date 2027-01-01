// localRecords.js — Authoritative local DNS record lookup via Redis.
// Records are managed in the ClassGuard API and cached here for sub-ms lookups.

const redis = require('./redis');

const RECORDS_KEY = 'classguard:dns:local:records'; // Hash: "{TYPE}:{fqdn}" → JSON answers
const ZONES_KEY   = 'classguard:dns:local:zones';   // Set of zone names we're authoritative for

const TYPE_NAMES = {
  1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA',
  12: 'PTR', 15: 'MX', 16: 'TXT', 28: 'AAAA', 33: 'SRV',
};
const CNAME = 5;

// A copy for when Redis is away, so printers and servers keep their names.
const COPY_EVERY_MS = 60_000;
let copy = { zones: [], records: {} };

async function takeCopy() {
  const [zones, records] = await Promise.all([redis.smembers(ZONES_KEY), redis.hgetall(RECORDS_KEY)]);
  copy = { zones, records };
}
redis.on('ready', () => takeCopy().catch(() => {}));
setInterval(() => takeCopy().catch(() => {}), COPY_EVERY_MS).unref();

const getRecords = (fields) => redis.hmget(RECORDS_KEY, ...fields).catch(() => fields.map(f => copy.records[f] || null));

// The zone we're authoritative for that covers this domain, or undefined
async function localZone(domain) {
  const zones = await redis.smembers(ZONES_KEY).catch(() => copy.zones);
  return zones.find(z => domain === z || domain.endsWith(`.${z}`));
}

const parse = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };

// The records of one name: of the type asked for, or else its CNAME. A name
// without any record of its own gets those of the nearest "*" above it.
async function recordsAt(domain, typeName, zone) {
  const types  = Object.values(TYPE_NAMES);
  const fields = (name) => types.map(t => `${t}:${name}`);
  let found = await getRecords(fields(domain));
  for (let parent = domain; !found.some(Boolean) && parent !== zone;) {
    parent = parent.slice(parent.indexOf('.') + 1);
    found  = await getRecords(fields(`*.${parent}`));
  }
  const records = parse(found[types.indexOf(typeName)]) || parse(found[types.indexOf('CNAME')]) || [];
  return records.map(r => ({ ...r, name: domain }));
}

// Resolve a local DNS query.
// Returns:
//   null — not our zone, caller should proceed with normal pipeline
//   { answers, target } — answers may be empty (no such record). target is set
//   when a CNAME points at a name outside our zones, which the caller looks up.
async function lookupLocal(domain, typeNum) {
  const typeName = TYPE_NAMES[typeNum];
  if (!typeName) return null;

  const answers = [];
  let name = domain;
  for (let hops = 0; hops < 8; hops++) {
    const zone = await localZone(name).catch(() => undefined);
    if (!zone) return hops ? { answers, target: name } : null;

    const records = await recordsAt(name, typeName, zone).catch(() => []);
    answers.push(...records);
    const next = typeNum !== CNAME && records[0]?.type === CNAME && records[0].domain;
    if (!next) break;
    name = next.toLowerCase().replace(/\.$/, '');
  }
  return { answers };
}

module.exports = { lookupLocal };
