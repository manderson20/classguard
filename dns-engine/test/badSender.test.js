// One packet that can't be answered must not stop DNS for the whole school.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');

test('failing to answer a sender is ignored', async () => {
  const DNS = require('dns2');
  let options;
  const real = DNS.createServer;
  DNS.createServer = (o) => { options = o; return { on() {}, listen() {}, close() {} }; };
  after(() => { DNS.createServer = real; });
  process.env.DNS_HTTP_PORT = '0';
  require('../src/index');

  const failed = [];
  process.prependListener('unhandledRejection', (err) => failed.push(err));
  const socket = dgram.createSocket('udp4');
  // What dns2 does for a sender that says it's on port 0.
  const send = () => new Promise((resolve, reject) => socket.send(Buffer.from('x'), 0, '127.0.0.1', e => (e ? reject(e) : resolve())));
  const request = new DNS.Packet();
  await options.handle(request, send, { address: '127.0.0.1', port: 0 });
  await new Promise(r => setTimeout(r, 50));
  socket.close();
  assert.deepEqual(failed, []);
  setImmediate(() => process.exit(0)); // Redis keeps retrying
});
