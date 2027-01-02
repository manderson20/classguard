// Keeps the permission list, the API and the menu in step. If one of these
// fails after you add a feature, see the header of
// src/services/permissionCatalog.js for the three places to touch.
// No database needed. Run: npm test (it force-exits, because loading the routes
// opens database and Redis handles).
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const { pathToFileURL } = require('node:url');

const { PERMISSIONS, PERMISSION_SET, TEACHER_PERMISSIONS, withView } = require('../src/services/permissionCatalog');
const { convertLegacyKeys } = require('../src/services/roleSync');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

// Routes that deliberately need no permission. Everything else must have one.
// Adding a line here is a security decision: say why.
const NO_PERMISSION_NEEDED = new Set([
  // Signing in and out, and first-time setup
  'GET /auth/setup-status',
  'GET /auth/public-config',
  'POST /auth/setup',
  'POST /auth/login',
  'POST /auth/google',
  'GET /auth/me',
  'POST /auth/refresh',
  'DELETE /auth/logout',
  'POST /impersonation/end',
  'GET /site-address/hello/:token', // asked by the server itself
  // Own data only, any signed-in person
  'GET /lesson-notes/:id', // shared with the student's class
  'GET /lesson-notes/:id/pdf',
  'GET /lesson-notes/:id/slide/:pageId',
  'GET /users/me/effective-policy',
  // Student devices, limited to the student or device calling
  'POST /extension/auth',
  'POST /extension/register',
  'POST /extension/heartbeat',
  'POST /extension/lockdown/:sessionId/event',
  'POST /extension/tab-event',
  'POST /extension/site-check',
  'POST /extension/attempt',
  'POST /extension/may-open',
  'POST /extension/staff-blocked',
  'POST /extension/staff-request',
  'POST /extension/image-hit',
  'POST /extension/override',
  'POST /extension/raise-hand',
  'GET /extension/policy',
  'GET /extension/managed-config',
  'GET /extension/keywords',
  'POST /extension/screenshot',
  'POST /extension/ai-chat',
  'GET /extension/concern-rules',
  'POST /extension/concern',
  'POST /extension/liveview-frame',
  'GET /youtube/video-info',
  'GET /pc-app/update',
  'GET /pc-app/download/:platform',
  'POST /pc-app/check-in',
  'POST /pc-app/live',
  'POST /pc-app/reply',
  'POST /pc-app/override',
  'GET /mac-app/update',
  'GET /mac-app/ClassGuard.pkg',
  'GET /mac-app/manifest.plist',
  'POST /mac-app/check-in',
  'POST /mac-app/live',
  'POST /mac-app/reply',
  'POST /mac-app/site-filter',
  'POST /mac-app/override',
  // Block page and login page, before anyone signs in
  'GET /branding',
  'POST /unblock-requests',
  'POST /unblock-requests/answers/seen', // marks the signed-in person's own answers
  'POST /override-codes/verify',
  // Chat members only, checked per thread in the handlers
  'GET /chat/threads',
  'GET /chat/threads/:id',
  'GET /chat/threads/:id/messages',
  'POST /chat/threads/:id/messages',
  'POST /chat/threads/:id/messages/attachment',
  'GET /chat/messages/:id/attachment',
  'PATCH /chat/threads/:id/read',
  'DELETE /chat/messages/:id',
  // Students joining a lesson by code
  'GET /classpulse/join/:code',
  'POST /classpulse/join/:code',
  'GET /classpulse/sessions/:id/current',
  'POST /classpulse/sessions/:id/my-slide',
  'POST /classpulse/sessions/:id/check',
  'POST /classpulse/sessions/:id/response',
  'GET /classpulse/sessions/:id/cards', // flashcards: only a student who joined, and their own marks
  'POST /classpulse/sessions/:id/cards/:cardId',
  'PUT /classpulse/sessions/:id/cards/:cardId/example',
  'POST /classpulse/sessions/:id/my-video',
  'GET /classpulse/slide-image/:pageId',
  'GET /classpulse/slide-audio/:pageId',
  'GET /classpulse/slide-video/:pageId', // a key in the address, which only people in the lesson get
  // My Lesson on iPads: a printed card is the sign-in, the rest is the student's own
  'POST /my-lesson/card',
  'POST /my-lesson/stay',
  'GET /my-lesson',
  'POST /my-lesson/sign-out',
  // Other servers and services: a one-time join token, a shared secret or an API token, or a bare status flag
  'POST /backup/restore-status', // the one-time ticket from the restore; only says whether it's done
  'GET /ha/role-check',
  'GET /ha/can-reach-primary',
  'GET /ha/vip-report',
  'POST /ha/join',
  'POST /radius/authorize',
  'POST /radius/authenticate',
  'POST /radius/authorize-cert',
  'POST /radius/accounting',
  'GET /lookup',
  'GET /metrics',
  'GET /metrics/system',
  'GET /metrics/cluster',
  'GET /metrics/history',
]);

// Pages with their own sign-in or access check, for students, or the catch-all.
const OPEN_PAGES = new Set([
  '/admin/staff-analytics', '/admin/dry-run', '/admin/policy-simulator', '/admin/policy-inheritance', '/admin/ipam/subnets/*', // old addresses, which only redirect
  '/setup', '/login', '/auth/callback', '/wallboard', '/wizard', '/pulse', '/pulse/:code', '/pulse/notes/:id', '/my-lesson', '/*',
]);

// Every route in the API with the guards that run before its handler.
function allRoutes() {
  const mounts = [...read('src', 'index.js').matchAll(/app\.use\('([^']+)',\s*require\('\.\/routes\/(\w+)'\)\)/g)];
  assert.ok(mounts.length > 50, 'found the route mounts in src/index.js');
  return mounts.flatMap(([, prefix, file]) => {
    const guards = [];
    const routes = [];
    for (const layer of require(`../src/routes/${file}`).stack) {
      if (!layer.route) { guards.push(layer.handle); continue; }
      const own = layer.route.stack.map(l => l.handle);
      for (const method of Object.keys(layer.route.methods)) {
        const access = [...guards, ...own].map(h => h.access).filter(Boolean);
        routes.push({ file, method: method.toUpperCase(), path: layer.route.path, access,
          name: `${method.toUpperCase()} ${prefix.replace('/api/v1', '')}${layer.route.path === '/' ? '' : layer.route.path}` });
      }
    }
    return routes;
  });
}
const routes = allRoutes();
const decides = (a) => a.resolve || a.staff || a.superadmin || a.local;

test('every API route says who may use it', () => {
  const forgotten = routes
    .filter(r => !r.access.some(decides) && !NO_PERMISSION_NEEDED.has(r.name))
    .map(r => r.name);
  assert.deepEqual(forgotten, [], 'add requirePermission() to these routes');
});

test('a permission check always comes after sign-in', () => {
  const wrong = routes.filter(r => {
    const first = r.access.findIndex(a => decides(a) && !a.local);
    return first >= 0 && !r.access.slice(0, first).some(a => a.authenticated);
  }).map(r => r.name);
  assert.deepEqual(wrong, []);
});

test('the no-permission list has no stale entries', () => {
  const open = new Set(routes.filter(r => !r.access.some(decides)).map(r => r.name));
  assert.deepEqual([...NO_PERMISSION_NEEDED].filter(n => !open.has(n)), []);
});

test('routes only ask for permissions that exist', () => {
  const unknown = new Set();
  for (const r of routes) {
    for (const a of r.access.filter(x => x.resolve)) {
      for (const p of a.resolve(r.method, r.path)) if (!PERMISSION_SET.has(p)) unknown.add(`${r.name}: ${p}`);
    }
  }
  assert.deepEqual([...unknown], []);
});

test('every permission in the list does something', () => {
  const used = new Set(routes.flatMap(r => r.access.filter(a => a.resolve).flatMap(a => a.resolve(r.method, r.path))));
  // Checked inside handlers or socket events rather than by a route guard.
  const src = ['routes', 'sockets', 'middleware', 'services']
    .flatMap(d => fs.readdirSync(path.join(__dirname, '../src', d)).filter(f => f.endsWith('.js') && f !== 'permissionCatalog.js' && f !== 'roleSync.js').map(f => read('src', d, f)))
    .join('\n');
  for (const p of PERMISSIONS) if (src.includes(`'${p}'`)) used.add(p);
  assert.deepEqual(PERMISSIONS.filter(p => !used.has(p)), []);
});

test('every page has a permission, and every permission named in the UI exists', async () => {
  const front = path.join(__dirname, '../../frontend/src');
  const { PAGE_ACCESS, STAFF, SUPERADMIN } = await import(pathToFileURL(path.join(front, 'lib/access.js')));
  const named = Object.values(PAGE_ACCESS).flat().filter(p => p !== STAFF && p !== SUPERADMIN);
  assert.deepEqual(named.filter(p => !PERMISSION_SET.has(p)), []);

  const files = fs.readdirSync(front, { recursive: true }).filter(f => /\.jsx?$/.test(f));
  const inCode = files.flatMap(f => [...fs.readFileSync(path.join(front, f), 'utf8').matchAll(/\bcan(?:Here)?\('([^']+)'\)/g)].map(m => m[1]));
  assert.ok(inCode.length > 10);
  assert.deepEqual(inCode.filter(p => !PERMISSION_SET.has(p)), []);

  const app = fs.readFileSync(path.join(front, 'App.jsx'), 'utf8');
  const layout = fs.readFileSync(path.join(front, 'components/Layout.jsx'), 'utf8');
  const links = [...layout.matchAll(/\bto:\s*'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(links.filter(l => !(l in PAGE_ACCESS)), [], 'menu links without an entry in lib/access.js');
  const paths = [...app.matchAll(/<Route\s+path="([^"]+)"/g)].map(m => (m[1].startsWith('/') ? m[1] : `/${m[1]}`));
  assert.deepEqual(paths.filter(p => !(p in PAGE_ACCESS) && !OPEN_PAGES.has(p)), [], 'pages without an entry in lib/access.js');
  assert.deepEqual(Object.keys(PAGE_ACCESS).filter(p => !paths.includes(p)), [], 'entries for pages that no longer exist');
});

test('edit and delete always come with view', () => {
  assert.deepEqual(withView(['dhcp.delete']).sort(), ['dhcp.delete', 'dhcp.view']);
  const teacher = new Set(TEACHER_PERMISSIONS);
  assert.deepEqual(withView(TEACHER_PERMISSIONS).filter(p => !teacher.has(p)), []);
});

test('roles from before 0.25 keep every action of what they had, and nothing else gated', () => {
  const now = new Set(convertLegacyKeys(['dhcp', 'integrations', 'ipv6_config']));
  for (const p of ['dhcp.view', 'dhcp.edit', 'dhcp.delete', 'integrations.edit', 'infoseciq.edit', 'api_tokens.delete']) assert.ok(now.has(p), p);
  for (const p of ['settings.view', 'impersonate_users.edit', 'policies.view', 'reports.view']) assert.ok(!now.has(p), p);
  assert.deepEqual([...now].filter(p => !PERMISSION_SET.has(p)), []);
});

test('what the UI shows to limited roles is what the API lets them do', async () => {
  const front = path.join(__dirname, '../../frontend/src');
  const { inPlaces } = require('../src/services/permissionCatalog');
  const { PAGE_ACCESS, PAGES_IN_PLACES } = await import(pathToFileURL(path.join(front, 'lib/access.js')));
  for (const page of PAGES_IN_PLACES) assert.ok([PAGE_ACCESS[page]].flat().some(inPlaces), page);
  const files = fs.readdirSync(front, { recursive: true }).filter(f => /\.jsx?$/.test(f));
  const inCode = files.flatMap(f => [...fs.readFileSync(path.join(front, f), 'utf8').matchAll(/\bcanHere\('([^']+)'\)/g)].map(m => m[1]));
  assert.ok(inCode.length > 10);
  assert.deepEqual(inCode.filter(p => !inPlaces(p)), []);
});
