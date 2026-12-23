/**
 * Ends a live network session by telling the network equipment to drop the
 * device, rather than only marking the session ended in our own table.
 *
 * Two ways to do it:
 *   - RADIUS Disconnect-Request (RFC 5176) sent to the NAS. Works with any
 *     vendor, but the NAS must have dynamic authorization turned on and must
 *     accept requests from the address this server sends from.
 *   - The UniFi controller's own "reconnect client" command, tried first for
 *     UniFi. UniFi APs silently ignore Disconnect-Requests from any address
 *     other than the RADIUS server in their profile. That's the VIP, while
 *     packets leaving this container carry the node's own address.
 */

const crypto = require('crypto');
const dgram  = require('dgram');
const net    = require('net');
const { pool } = require('../db');

const CODE = { DISCONNECT_REQUEST: 40, DISCONNECT_ACK: 41, DISCONNECT_NAK: 42 };
const ATTR = {
  NAS_IP_ADDRESS: 4, CALLING_STATION_ID: 31, ACCT_SESSION_ID: 44,
  EVENT_TIMESTAMP: 55, MESSAGE_AUTHENTICATOR: 80, ERROR_CAUSE: 101,
};
const ERROR_CAUSES = {
  401: 'unsupported attribute', 402: 'missing attribute', 403: 'NAS identification mismatch',
  404: 'invalid request', 405: 'unsupported service', 406: 'unsupported extension',
  501: 'administratively prohibited', 502: 'request not routable',
  503: 'session not found', 504: 'session not removable', 506: 'resources unavailable',
};
const SESSION_NOT_FOUND = 503;

const DEFAULT_COA_PORT = 3799;
const ATTEMPTS   = 3;
const TIMEOUT_MS = 1500;

function encodeAttr(type, value) {
  const body = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
  if (body.length > 253) throw new Error(`RADIUS attribute ${type} is too long`);
  return Buffer.concat([Buffer.from([type, body.length + 2]), body]);
}

const uint32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const md5    = (...parts) => crypto.createHash('md5').update(Buffer.concat(parts)).digest();

// postgres returns INET without a mask for a single host, but be safe.
const hostOf = ip => String(ip || '').split('/')[0];

/**
 * Build a signed Disconnect-Request. Only session-identifying attributes go
 * in: RFC 5176 has the NAS match on *every* attribute sent, and User-Name is
 * often the anonymous outer identity on the NAS side, which wouldn't match.
 */
function buildDisconnectRequest({ secret, acctSessionId, mac, nasIp, identifier, now = Date.now() }) {
  const attrs = [];
  if (net.isIPv4(hostOf(nasIp))) {
    attrs.push(encodeAttr(ATTR.NAS_IP_ADDRESS, Buffer.from(hostOf(nasIp).split('.').map(Number))));
  }
  if (mac) {
    attrs.push(encodeAttr(ATTR.CALLING_STATION_ID, mac.toUpperCase().replace(/:/g, '-')));
  }
  attrs.push(encodeAttr(ATTR.ACCT_SESSION_ID, acctSessionId));
  attrs.push(encodeAttr(ATTR.EVENT_TIMESTAMP, uint32(Math.floor(now / 1000))));
  attrs.push(encodeAttr(ATTR.MESSAGE_AUTHENTICATOR, Buffer.alloc(16)));

  const body   = Buffer.concat(attrs);
  const packet = Buffer.concat([Buffer.alloc(20), body]);
  packet[0] = CODE.DISCONNECT_REQUEST;
  packet[1] = identifier ?? crypto.randomInt(256);
  packet.writeUInt16BE(packet.length, 2);

  // Both signatures are computed with the authenticator field zeroed, and
  // the Message-Authenticator (last attribute) has to be filled in first.
  crypto.createHmac('md5', secret).update(packet).digest().copy(packet, packet.length - 16);
  md5(packet, Buffer.from(secret)).copy(packet, 4);
  return packet;
}

/**
 * Parse and authenticate a reply. Returns null for anything that isn't a
 * correctly signed answer to this request, so a forged packet can't make a
 * session look ended.
 */
function parseDisconnectReply(reply, request, secret) {
  if (reply.length < 20 || reply[1] !== request[1]) return null;
  const length = reply.readUInt16BE(2);
  if (length < 20 || length > reply.length) return null;
  if (reply[0] !== CODE.DISCONNECT_ACK && reply[0] !== CODE.DISCONNECT_NAK) return null;

  const attrs    = reply.subarray(20, length);
  const expected = md5(reply.subarray(0, 4), request.subarray(4, 20), attrs, Buffer.from(secret));
  if (!crypto.timingSafeEqual(expected, reply.subarray(4, 20))) return null;

  let errorCause = null;
  for (let i = 0; i + 2 <= attrs.length;) {
    const len = attrs[i + 1];
    if (len < 2 || i + len > attrs.length) return null;
    if (attrs[i] === ATTR.ERROR_CAUSE && len === 6) errorCause = attrs.readUInt32BE(i + 2);
    i += len;
  }
  return { ack: reply[0] === CODE.DISCONNECT_ACK, errorCause };
}

/** Send a Disconnect-Request and wait for the answer → { ack, errorCause } or { timeout: true }. */
function sendDisconnectRequest({ host, port = DEFAULT_COA_PORT, secret, attempts = ATTEMPTS, timeoutMs = TIMEOUT_MS, ...session }) {
  const request = buildDisconnectRequest({ secret, ...session });
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket(net.isIPv6(host) ? 'udp6' : 'udp4');
    let timer;
    let sent = 0;
    const finish = (settle, value) => {
      clearTimeout(timer);
      socket.close();
      settle(value);
    };
    const attempt = () => {
      if (sent >= attempts) return finish(resolve, { timeout: true });
      sent += 1;
      socket.send(request);
      timer = setTimeout(attempt, timeoutMs);
    };
    socket.on('error', err => {
      // Nothing listening on the port (ICMP unreachable) — same as silence.
      if (err.code === 'ECONNREFUSED') return finish(resolve, { timeout: true });
      finish(reject, err);
    });
    socket.on('message', msg => {
      const reply = parseDisconnectReply(msg, request, secret);
      if (reply) finish(resolve, reply);
    });
    // connect() makes the kernel drop packets from any other address.
    socket.connect(port, host, attempt);
  });
}

async function viaUnifi(session) {
  const { rows } = await pool.query(
    `SELECT * FROM network_controllers WHERE vendor = 'unifi' AND is_active = true ORDER BY created_at`
  );
  if (!rows.length) return { ended: false, message: 'no active UniFi controller is configured' };

  const unifi  = require('./network/unifi');
  const errors = [];
  for (const controller of rows) {
    try {
      // With several controllers, only the one managing this access point
      // can drop the device; the others accept the command and do nothing.
      if (rows.length > 1) {
        const devices = await unifi.fetchDevices(controller);
        if (!devices.some(d => d.ip === hostOf(session.nas_ip))) continue;
      }
      await unifi.reconnectClient(controller, session.mac_address);
      return { ended: true, method: 'unifi', message: 'The UniFi controller disconnected the device.' };
    } catch (err) {
      errors.push(`UniFi controller ${controller.name}: ${err.message}`);
    }
  }
  return { ended: false, message: errors.join('; ') || 'no UniFi controller manages this access point' };
}

async function viaRadius(session, nas) {
  const host = hostOf(session.nas_ip);
  const port = nas.coa_port || DEFAULT_COA_PORT;
  const reply = await sendDisconnectRequest({
    host, port, secret: nas.shared_secret,
    acctSessionId: session.acct_session_id, mac: session.mac_address, nasIp: host,
  });

  if (reply.ack) return { ended: true, method: 'radius', message: `${nas.name} disconnected the device.` };
  if (reply.timeout) {
    return { ended: false, message: `${nas.name} (${host}) didn't answer on UDP port ${port}. Check that RADIUS disconnect (CoA) is turned on there and accepts requests from this server` };
  }
  if (reply.errorCause === SESSION_NOT_FOUND) {
    return { ended: true, method: 'radius', message: `${nas.name} says this session had already ended.` };
  }
  const cause = ERROR_CAUSES[reply.errorCause] || (reply.errorCause ? `error ${reply.errorCause}` : 'no reason given');
  return { ended: false, message: `${nas.name} refused to disconnect the device (${cause})` };
}

/**
 * Disconnect a radius_sessions row. → { ended, method?, message }.
 * `ended` is true only when the equipment confirmed it.
 */
async function disconnectSession(session) {
  if (!session.nas_ip) {
    return { ended: false, message: 'This session has no switch or access point address, so there is nothing to send the disconnect to.' };
  }
  const { rows: [nas] } = await pool.query(
    'SELECT name, vendor, shared_secret, coa_port FROM radius_nas WHERE host(ip_address) = $1',
    [hostOf(session.nas_ip)]
  );

  const failures = [];
  const attempt = async (fn) => {
    const result = await fn().catch(err => ({ ended: false, message: err.message }));
    if (!result.ended) failures.push(result.message);
    return result.ended ? result : null;
  };

  // Wi-Fi only: the controller's reconnect command doesn't act on wired ports.
  if (nas?.vendor === 'unifi' && session.mac_address && session.ssid) {
    const done = await attempt(() => viaUnifi(session));
    if (done) return done;
  }
  if (nas) {
    const done = await attempt(() => viaRadius(session, nas));
    if (done) return done;
  } else {
    failures.push(`${hostOf(session.nas_ip)} isn't in NAS Clients, so its shared secret isn't known`);
  }
  return { ended: false, message: `${failures.join('. ')}.` };
}

module.exports = {
  disconnectSession, sendDisconnectRequest, buildDisconnectRequest, parseDisconnectReply,
};
