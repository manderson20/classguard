// A signed-in student can send anything over the live connection. None of it may
// stop the server. No database needed.
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const setupSockets = require('../src/sockets');

test('odd messages are ignored', async () => {
  const io = new EventEmitter();
  io.use = () => {};
  io.to = io.in = () => ({ emit() {}, except: () => ({ emit() {} }), fetchSockets: async () => [] });
  setupSockets(io);

  const socket = new EventEmitter();
  Object.assign(socket, { user: { userId: 'u1', role: 'student', permissions: new Set() }, join() {}, leave() {}, emit: EventEmitter.prototype.emit });
  const failed = [];
  const note = (err) => failed.push(err);
  process.on('unhandledRejection', note);
  io.emit('connection', socket);

  const events = socket.eventNames();
  assert.ok(events.includes('classpulse:heartbeat'));
  for (const event of events) {
    for (const args of [[], [null], [undefined], [1], ['x'], [[]], [{ toString: 1, valueOf: 1 }], [{ sessionId: { toString: 1, valueOf: 1 } }]]) {
      socket.emit(event, ...args);
    }
  }
  await new Promise(r => setTimeout(r, 200));
  process.off('unhandledRejection', note);
  assert.deepEqual(failed, []);
});
