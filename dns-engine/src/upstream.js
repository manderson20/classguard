const net         = require('net');
const DNS         = require('dns2');
const policyCache = require('./policyCache');

// Map dns2 numeric TYPE values to strings the client understands
const TYPE_NAMES = {
  1:   'A',
  2:   'NS',
  5:   'CNAME',
  6:   'SOA',
  12:  'PTR',
  15:  'MX',
  16:  'TXT',
  28:  'AAAA',
  33:  'SRV',
  255: 'ANY',
};

const ANSWER_WAIT_MS = 4000; // when there is no other server left to ask
const SWITCH_WAIT_MS = 2000; // before asking the next one
const FAILS_TO_SKIP  = 3; // in a row, so one slow website doesn't count
const SKIP_MS        = 30_000;

// server address -> { fails, skipUntil }. Every server here was chosen by the
// school, and they are only ever asked one after the other: sending a question
// to two at once could let an answer through that the first one filters.
const health = new Map();

// A server that stopped answering goes to the back of the line, so lookups don't
// each wait for it. Every SKIP_MS one lookup tries it again in its usual place.
function inOrder(servers, now = Date.now()) {
  const ready = [], skipped = [];
  for (const server of new Set(servers)) {
    const state = health.get(server);
    if (!state || state.fails < FAILS_TO_SKIP) ready.push(server);
    else if (now >= state.skipUntil) { state.skipUntil = now + SKIP_MS; ready.push(server); }
    else skipped.push(server);
  }
  return [...ready, ...skipped];
}

function noteFailure(server, now = Date.now()) {
  const fails = (health.get(server)?.fails || 0) + 1;
  health.set(server, { fails, skipUntil: now + SKIP_MS });
  if (fails === FAILS_TO_SKIP) console.warn(`[dns] ${server} is not answering, asking the other servers first`);
}

function noteAnswer(server) {
  if (health.get(server)?.fails >= FAILS_TO_SKIP) console.log(`[dns] ${server} is answering again`);
  health.delete(server);
}

const send = (server, name, typeName, timeout) =>
  DNS.UDPClient({ dns: server, timeout, socketType: net.isIPv6(server) ? 'udp6' : 'udp4' })(name, typeName);

const { SERVFAIL, REFUSED } = DNS.Packet.RCODE;

/**
 * Ask these servers in order until one answers. nextOnRefusal also tries the
 * next one after "I can't" (SERVFAIL, REFUSED). Leave it off for the upstream
 * servers, because a filter may block a site by refusing.
 * Returns a dns2 Packet, or throws when no server answered at all.
 */
async function ask(servers, name, typeNum, { nextOnRefusal = false, transport = send } = {}) {
  const typeName = TYPE_NAMES[typeNum] || 'A';
  const list = inOrder(servers);
  let refusal, lastErr;
  for (const [i, server] of list.entries()) {
    try {
      const packet = await transport(server, name, typeName, i < list.length - 1 ? SWITCH_WAIT_MS : ANSWER_WAIT_MS);
      noteAnswer(server);
      if (!nextOnRefusal || ![SERVFAIL, REFUSED].includes(packet.header?.rcode)) return packet;
      refusal ??= packet;
    } catch (err) {
      noteFailure(server);
      lastErr = err;
    }
  }
  if (refusal) return refusal;
  throw lastErr || new Error('No DNS servers configured');
}

/**
 * Ask the upstream servers from Settings. AAAA lookups try the optional IPv6
 * list first and then the IPv4 one. That list isn't required: servers reached
 * over IPv4 answer AAAA lookups too.
 */
async function resolve(name, typeNum) {
  const s = await policyCache.getDnsEngineSettings();
  return ask(TYPE_NAMES[typeNum] === 'AAAA' ? [...s.upstreamIpv6, ...s.upstreamIpv4] : s.upstreamIpv4, name, typeNum);
}

module.exports = { resolve, ask, health };
