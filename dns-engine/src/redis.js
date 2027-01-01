const Redis  = require('ioredis');
const config = require('./config');

// A lookup must never wait for Redis to come back: callers then go by what
// they have in memory. So commands fail at once while it's away, and after a
// second when it stops answering.
const redis = new Redis(config.redis.url, {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 0,
  commandTimeout: 1000,
  connectTimeout: 3000,
  lazyConnect: false,
  // resolver.js issues each query's lookups concurrently; auto-pipelining
  // coalesces them into a single write/round trip on this connection.
  enableAutoPipelining: true,
});

let lastError = null; // once per problem, not for every attempt to reconnect
redis.on('error', (err) => {
  if (err.message !== lastError) console.error('[redis] error:', err.message);
  lastError = err.message;
});
redis.on('ready', () => { lastError = null; console.log('[redis] connected'); });

// A Redis that is connected but doesn't answer would cost every lookup a second
// at each step. Dropping the connection makes commands fail at once again; it's
// only used after it has answered.
setInterval(() => {
  if (redis.status !== 'ready') return;
  redis.ping().catch(() => { if (redis.status === 'ready') redis.disconnect(true); });
}, 2000).unref();

module.exports = redis;
