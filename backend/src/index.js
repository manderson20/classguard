require('dotenv').config();
const http    = require('http');
const express = require('express');
const helmet  = require('helmet');
const cors    = require('cors');
const jwt     = require('jsonwebtoken');
const { rateLimit } = require('express-rate-limit');
const { Server }    = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');
const Redis = require('ioredis');

const config          = require('./config');
const { localOnly }   = require('./middleware/permissions');
const setupSockets    = require('./sockets');
const { studentLimit } = require('./services/fairUse');
const { mayAsk } = require('./services/lessonSignIns');
const { mayWatch } = require('./services/classpulseVideo');
const { startScheduler } = require('./services/scheduler');
const { startHeartbeat } = require('./routes/ha');
const radiusSecret = require('./services/radiusSecret');
const { same } = require('./services/clusterLink');

const app    = express();
const server = http.createServer(app);
// nginx keeps connections open for up to 60 seconds to use them again (see
// frontend/nginx.conf). Closing one first would fail the request it just sent.
server.keepAliveTimeout = 75_000;

// Trust the nginx reverse proxy (one hop) so req.ip reflects the real client
// from X-Forwarded-For — without this, every request behind nginx resolves
// to the same address, which collapses rate limiting into one shared bucket
// across every client instead of one bucket per client.
app.set('trust proxy', 1);

// ---------------------------------------------------------------------------
// Security headers
// ---------------------------------------------------------------------------
app.use(helmet());

// ---------------------------------------------------------------------------
// CORS — allow the React frontend origin
// ---------------------------------------------------------------------------
app.use(cors({
  origin: config.frontendUrl,
  credentials: true,
}));

// ---------------------------------------------------------------------------
// Rate limiting — this only needs to stop *unauthenticated* abuse (anonymous
// probing, brute force) — once a request carries a JWT that actually
// verifies, the limiter does nothing useful by throttling it too: the route
// itself already re-checks the token, and an admin with several dashboard
// tabs open generates far more than a "normal" request volume legitimately.
// So: a real (signature-verified) Bearer token skips this limiter entirely;
// anonymous traffic still gets a generous backstop. Login/auth keeps its
// own separate, much stricter limiter since that's the actual brute-force
// surface (see routes/auth.js) and by definition has no token yet.
// ---------------------------------------------------------------------------
function claimsOf(req) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  try {
    return jwt.verify(header.slice(7), config.jwt.secret);
  } catch {
    return null;
  }
}
// Students have their own limit, per account. Before the body is read.
app.use('/api/', (req, res, next) => {
  req.claims = claimsOf(req);
  // An unexpected error can name tables, files or servers. Staff see it, students don't.
  if (req.claims?.role === 'student') {
    const json = res.json.bind(res);
    res.json = (body) => json(res.statusCode === 500 && body?.error ? { error: 'Something went wrong. Please try again.' } : body);
  }
  // Signed in on the My Lesson page, which only opens ClassPulse lessons.
  if (!mayAsk(req.claims, req.method, req.path)) return res.status(403).json({ error: 'This sign-in only opens WingBeat lessons.' });
  studentLimit(req.claims, req, res, next);
});

// A video is loaded in many small parts, without a sign-in but with a key.
const watchesVideo = (req) => { const page = req.path.match(/^\/v1\/classpulse\/slide-video\/([^/]+)$/); return !!page && mayWatch(page[1], req.query.key); };

app.use('/api/', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 3000,
  standardHeaders: true,
  legacyHeaders: false,
  // Every student Mac checks in all day, often from behind one shared address.
  // Those routes have their own limits (see routes/macApp.js and routes/pcApp.js).
  // The same goes for a student's sign-in in Chrome (routes/extension.js).
  // ClassGuard's own parts, such as the DNS filter and Wi-Fi sign-in, all come
  // from one address and ask more the more people there are. Refusing them would
  // switch off filtering and Wi-Fi. They show this server's own secret, or the
  // one for Wi-Fi sign-in, and a wrong one still counts.
  skip: async (req) => same(req.headers['x-internal-secret'], process.env.INTERNAL_SECRET) || req.path === '/v1/extension/auth' || /^\/v1\/(mac|pc)-app\/(check-in|live|reply|site-filter|override)$/.test(req.path) || !!req.claims || watchesVideo(req)
    || (req.path.startsWith('/v1/radius/') && await radiusSecret.check(req.headers['x-internal-secret']).catch(() => false)),
}));

// ---------------------------------------------------------------------------
// ACME HTTP-01 challenge — Let's Encrypt's validator fetches this directly
// over plain HTTP, unauthenticated, at the bare (non-/api) path. nginx proxies
// it straight through (see frontend/nginx.conf). See services/acmeTls.js.
// ---------------------------------------------------------------------------
app.get('/.well-known/acme-challenge/:token', (req, res) => {
  const keyAuth = require('./services/acmeTls').getHttp01KeyAuth(req.params.token);
  if (!keyAuth) return res.status(404).end();
  res.type('text/plain').send(keyAuth);
});

// ---------------------------------------------------------------------------
// Body parsing
// ---------------------------------------------------------------------------
// 20mb to comfortably fit a JSON-escaped PHPiPAM mysqldump upload (see
// routes/ipam.js POST /import/phpipam-dump) — everything else stays well under this.
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true }));

// ---------------------------------------------------------------------------
// Impersonation audit — logs every mutating request made while an admin is
// "viewing as" a teacher (see routes/impersonation.js). Needs req.body, so
// it has to run after the body-parsing block above; needs to see every
// router, so it's global rather than per-route.
// ---------------------------------------------------------------------------
app.use(require('./middleware/impersonationAudit').impersonationAuditLogger);

// Writes down what staff change, for ClassGuard Usage > Changes. Before every router too.
app.use(require('./middleware/changeRecorder').changeRecorder);

// During a change of address: who still uses the old one.
app.use(require('./services/siteMove').watch);

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
app.use('/api/v1/auth',        require('./routes/auth'));
app.use('/api/v1/users',       require('./routes/users'));
app.use('/api/v1/impersonation', require('./routes/impersonation'));
app.use('/api/v1/groups',      require('./routes/groups'));
app.use('/api/v1/custom-roles', require('./routes/customRoles'));
app.use('/api/v1/account-types', require('./routes/accountTypes'));
app.use('/api/v1/policies',    require('./routes/policies'));
app.use('/api/v1/assignments', require('./routes/assignments'));
app.use('/api/v1/blocklists',  require('./routes/blocklists'));
app.use('/api/v1/categories',  require('./routes/categories'));
app.use('/api/v1/category-imports', require('./routes/categoryImports'));
app.use('/api/v1/windows-import',   require('./routes/windowsImport'));
app.use('/api/v1/site-reviews', require('./routes/siteReviews'));
app.use('/api/v1/picture-exceptions', require('./routes/pictureExceptions'));
app.use('/api/v1/dns',         require('./routes/dns'));
app.use('/api/v1/dns',         require('./routes/dnsRecords'));
app.use('/api/v1/penalty-box', require('./routes/penaltyBox'));
app.use('/api/v1/classes',     require('./routes/classes'));
app.use('/api/v1/scenes',      require('./routes/scenes'));
app.use('/api/v1/school-filters', require('./routes/schoolFilters'));
app.use('/api/v1/lock-history', require('./routes/lockHistory'));
app.use('/api/v1/extension',   require('./routes/extension'));
app.use('/api/v1/sync',        require('./routes/sync'));
app.use('/api/v1/dhcp',        require('./routes/dhcp'));
app.use('/api/v1/dhcpv6',      require('./routes/dhcpv6'));
app.use('/api/v1/ipam',        require('./routes/ipam'));
app.use('/api/v1/youtube',       require('./routes/youtube'));
app.use('/api/v1/branding',         require('./routes/branding'));
app.use('/api/v1/staff-requests', require('./routes/staffRequests'));
app.use('/api/v1/unblock-requests', require('./routes/unblockRequests'));
app.use('/api/v1/mac-control',      require('./routes/macControl'));
app.use('/api/v1/mac-app-use',      require('./routes/macAppUse'));
app.use('/api/v1/staff-codes',      require('./routes/staffCodes'));
app.use('/api/v1/screen-time',      require('./routes/screenTime'));
app.use('/api/v1/bell-schedule',    require('./routes/bellSchedule'));
app.use('/api/v1/lockdown',         require('./routes/lockdown'));
app.use('/api/v1/override-codes',   require('./routes/overrideCodes'));
app.use('/api/v1/settings',      require('./routes/settings'));
app.use('/api/v1/safety-recipients', require('./routes/safetyRecipients'));
app.use('/api/v1/concern-detection', require('./routes/concernDetection'));
app.use('/api/v1/integrations',  require('./routes/integrations'));
app.use('/api/v1/ha',            require('./routes/ha'));
app.use('/api/v1/ntp',           require('./routes/ntp'));
app.use('/api/v1/ai',            require('./routes/ai'));
app.use('/api/v1/ai-chats',      require('./routes/aiChats'));
app.use('/api/v1/network',       require('./routes/network'));
app.use('/api/v1/roster',        require('./routes/roster'));
app.use('/api/v1/schools',       require('./routes/schools'));
app.use('/api/v1/radius',        require('./routes/radius'));
app.use('/api/v1/tls',           require('./routes/tls'));
app.use('/api/v1/site-address',  require('./routes/siteAddress'));
app.use('/api/v1/analytics',     require('./routes/analytics'));
app.use('/api/v1/fleet',         require('./routes/fleet'));
app.use('/api/v1/device-protection', require('./routes/deviceProtection'));
app.use('/api/v1/passive-mode',  require('./routes/passiveMode'));
app.use('/api/v1/filter-groups', require('./routes/filterGroups'));
app.use('/api/v1/infoseciq',     require('./routes/infosecIq'));
app.use('/api/v1/phones',        require('./routes/phones'));
app.use('/api/v1/phones',        require('./routes/phoneChanges'));
app.use('/api/v1/chat',          require('./routes/chat'));
app.use('/api/v1/system',        require('./routes/systemHealth'));
app.use('/api/v1/internet-health', require('./routes/internetHealth'));
app.use('/api/v1/live-view',     require('./routes/liveView'));
app.use('/api/v1/vpn',           require('./routes/vpn'));
app.use('/api/v1/backup',        require('./routes/backup'));
app.use('/api/v1/security',      require('./routes/security'));
app.use('/api/v1/parent-report', require('./routes/parentReport'));
app.use('/api/v1/student-history', require('./routes/studentHistory'));
app.use('/api/v1/web-activity',  require('./routes/webActivity'));
app.use('/api/v1/reports',       require('./routes/reports'));
app.use('/api/v1/classpulse',    require('./routes/classpulse'));
app.use('/api/v1/lesson-notes',  require('./routes/lessonNotes'));
app.use('/api/v1/gradebook',     require('./routes/gradebook'));
app.use('/api/v1/my-lesson',     require('./routes/myLesson'));
app.use('/api/v1/student-cards', require('./routes/studentCards'));
app.use('/api/v1/lost-mode',     require('./routes/lostMode'));
app.use('/api/v1/filter-bypass', require('./routes/filterBypass'));
app.use('/api/v1/kb',            require('./routes/knowledgeBase'));
app.use('/api/v1/network-tools', require('./routes/networkTools'));
app.use('/api/v1/lookup',        require('./routes/lookup'));
app.use('/api/v1/api-tokens',    require('./routes/apiTokens'));
app.use('/api/v1/mac-app',       require('./routes/macApp'));
app.use('/api/v1/pc-app',        require('./routes/pcApp'));
app.use('/api/v1/mac-location',  require('./routes/macLocation'));
app.use('/metrics',              require('./routes/metrics'));

// Health check — used by Docker, load balancers, and the HA node registry
const healthLimiter = rateLimit({ windowMs: 60_000, max: 120, standardHeaders: true, legacyHeaders: false });
app.get('/health', healthLimiter, async (req, res) => {
  const { pool } = require('./db');
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', node: config.node.id, version: config.version });
  } catch {
    res.status(503).json({ status: 'error', node: config.node.id, detail: 'database unreachable' });
  }
});

// keepalived's check on this server (services/keepalived.js): may it hold the
// shared address? Not while it's unknown whether another server took over.
// keepalived asks 30 times a minute. Requests from the network are refused before
// they count, so that nobody can move the address by using up the limit.
const sharedAddressLimiter = rateLimit({ windowMs: 60_000, max: 300, standardHeaders: true, legacyHeaders: false });
app.get('/health/shared-address', localOnly, sharedAddressLimiter, async (req, res) => {
  if (require('./services/replaced').getState() !== 'current') return res.status(503).json({ status: 'replaced or unknown' });
  try {
    await require('./db').pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'database unreachable' });
  }
});

// 404 handler
app.use((req, res) => res.status(404).json({ error: 'Not found' }));

// Global error handler
const NOT_READABLE = new Set(['22P02', '22003', '22007', '22008']);
app.use((err, req, res, _next) => {
  console.error(err.stack);
  // The database couldn't read an id, address, date or number: the request is wrong, not the server.
  if (NOT_READABLE.has(err.code)) return res.status(400).json({ error: "Something you entered isn't valid. Check the addresses, dates and numbers." });
  res.status(500).json({ error: 'Internal server error' });
});

// ---------------------------------------------------------------------------
// Socket.io — Redis adapter enables multi-node pub/sub
// ---------------------------------------------------------------------------
const io = new Server(server, {
  cors: { origin: config.frontendUrl, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 100_000, // what browsers send here is small; pictures go over HTTP
});

(async () => {
  try {
    const pubClient = new Redis(config.redis.url);
    const subClient = pubClient.duplicate();
    io.adapter(createAdapter(pubClient, subClient));
  } catch {
    console.warn('Redis adapter unavailable — Socket.io running in single-node mode');
  }
})();

setupSockets(io);

// ---------------------------------------------------------------------------
// Graceful shutdown
// ---------------------------------------------------------------------------
const shutdown = async (signal) => {
  console.log(`${signal} received — shutting down`);
  server.close(async () => {
    const { pool } = require('./db');
    await pool.end().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000);
};

// Background work that fails on its own must not take the whole server down.
process.on('unhandledRejection', (err) => console.error('[server] unhandled error:', err));

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
server.listen(config.port, () => {
  console.log(`ClassHawk API  →  http://localhost:${config.port}  [${config.nodeEnv}]`);
  startScheduler();
  startHeartbeat();
  require('./services/acmeTls').syncCertFromDb();
});

module.exports = { app, io };
