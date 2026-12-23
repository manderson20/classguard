const test   = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const dgram  = require('node:dgram');
const { buildDisconnectRequest, parseDisconnectReply, sendDisconnectRequest } = require('../src/services/radiusDisconnect');

const secret  = 'example-secret';
const session = { acctSessionId: '5F3A-01', mac: 'aa:bb:cc:dd:ee:ff', nasIp: '192.0.2.10' };
const md5 = (...parts) => crypto.createHash('md5').update(Buffer.concat(parts)).digest();

// A NAS reply signed the way RFC 5176 says to.
function signedReply(request, code, attrs = Buffer.alloc(0), key = secret) {
  const header = Buffer.from([code, request[1], 0, 20 + attrs.length]);
  return Buffer.concat([header, md5(header, request.subarray(4, 20), attrs, Buffer.from(key)), attrs]);
}

function readAttrs(packet) {
  const out = {};
  for (let i = 20; i < packet.length; i += packet[i + 1]) out[packet[i]] = packet.subarray(i + 2, i + packet[i + 1]);
  return out;
}

async function withNas(onRequest, fn) {
  const nas = dgram.createSocket('udp4');
  let received = 0;
  nas.on('message', (msg, from) => {
    received += 1;
    const reply = onRequest(msg, received);
    if (reply) nas.send(reply, from.port, from.address);
  });
  await new Promise(resolve => nas.bind(0, '127.0.0.1', resolve));
  try {
    const result = await fn({ host: '127.0.0.1', port: nas.address().port, secret, timeoutMs: 60, ...session });
    return { result, received };
  } finally { nas.close(); }
}

test('the request identifies the session and is signed correctly', () => {
  const packet = buildDisconnectRequest({ secret, ...session, identifier: 7, now: 1_700_000_000_000 });
  assert.equal(packet[0], 40);
  assert.equal(packet[1], 7);
  assert.equal(packet.readUInt16BE(2), packet.length);

  const attrs = readAttrs(packet);
  assert.deepEqual([...attrs[4]], [192, 0, 2, 10]);
  assert.equal(attrs[31].toString(), 'AA-BB-CC-DD-EE-FF');
  assert.equal(attrs[44].toString(), '5F3A-01');
  assert.equal(attrs[55].readUInt32BE(), 1_700_000_000);

  const unsigned = Buffer.from(packet);
  unsigned.fill(0, 4, 20);
  assert.deepEqual(md5(unsigned, Buffer.from(secret)), packet.subarray(4, 20));
  unsigned.fill(0, unsigned.length - 16);
  assert.deepEqual(crypto.createHmac('md5', secret).update(unsigned).digest(), attrs[80]);
});

test('replies that are forged or malformed are ignored', () => {
  const request = buildDisconnectRequest({ secret, ...session });
  assert.deepEqual(parseDisconnectReply(signedReply(request, 41), request, secret), { ack: true, errorCause: null });

  const otherId = Buffer.from(request);
  otherId[1] ^= 1;
  for (const bad of [
    signedReply(request, 41, undefined, 'wrong-secret'),
    signedReply(otherId, 41),
    signedReply(request, 2),
    signedReply(request, 42, Buffer.from([101, 0])),
    Buffer.from('short'),
  ]) assert.equal(parseDisconnectReply(bad, request, secret), null);
});

test('a refusal carries its reason', async () => {
  const { result } = await withNas(req => signedReply(req, 42, Buffer.from([101, 6, 0, 0, 1, 0xf7])), sendDisconnectRequest);
  assert.deepEqual(result, { ack: false, errorCause: 503 });
});

test('a lost packet is sent again', async () => {
  const { result, received } = await withNas((req, n) => n === 2 && signedReply(req, 41), sendDisconnectRequest);
  assert.equal(result.ack, true);
  assert.equal(received, 2);
});

test('silence is reported as a timeout', async () => {
  const { result, received } = await withNas(() => null, sendDisconnectRequest);
  assert.deepEqual(result, { timeout: true });
  assert.equal(received, 3);
});
