// An administrator limited to some schools or OUs (services/places.js) must not
// reach anyone else, through any route that is open to them. Needs the migrated test
// database and Redis that CI provides.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const { EventEmitter } = require('node:events');
const HAS_DB = !!process.env.DATABASE_URL;
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

const { AREAS } = require('../src/services/permissionCatalog');

// Every route a limited role may use, and how it is checked below. 'one': asking
// about a student of another school is refused. 'list': they aren't in the answer.
// A new route with { places: true } belongs here, with a check.
const ROUTES = {
  'GET users/':                          'list',
  'GET users/:id':                       'one',
  'POST users/:id/turn-on':              'one',
  'GET users/:id/effective-policy':      'one',
  'GET accountTypes/':                   'names of account types, no people',
  'GET penaltyBox/':                     'list',
  'POST penaltyBox/':                    'one',
  'GET penaltyBox/requests':             'list',
  'GET penaltyBox/requests/pending-count': 'list',
  'PATCH penaltyBox/requests/:id':       'one',
  'POST penaltyBox/:studentId/allow-request': 'one',
  'DELETE penaltyBox/:studentId':        'one',
  'GET unblockRequests/':                'list',
  'GET unblockRequests/pending-count':   'list',
  'GET unblockRequests/open':            'list',
  'DELETE unblockRequests/open/:id':     'one',
  'GET unblockRequests/targets':         'list',
  'GET unblockRequests/reach':           'one',
  'PATCH unblockRequests/:id':           'one',
  'GET filterBypass/':                   'list',
  'POST filterBypass/:id/resolve':       'one',
  'GET extension/browser-history':       'list',
  'GET extension/screenshots':           'list',
  'GET extension/screenshots/:id/image': 'one',
  'GET extension/screenshots/:id/matches': 'one',
  'GET extension/screenshots/:id/history': 'one',
  'GET extension/urgent-waiting':        'list',
  'PATCH extension/screenshots/:id':     'one',
  'POST extension/request-screenshot':   'one',
  'GET analytics/usage':                'list',
  'GET analytics/usage/people':         'list',
  'GET analytics/usage/export.csv':     'list',
  'GET aiChats/':                        'list',
  'GET aiChats/waiting-count':           'list',
  'GET aiChats/services':                'names of AI services, no people',
  'GET aiChats/:id':                     'one',
  'PATCH aiChats/:id':                   'one',
  'DELETE aiChats/:id':                  'one',
  'GET lockHistory/':                    'list',
  'GET lockHistory/export.csv':          'list',
  'GET screenTime/summary':              'list',
  'GET screenTime/daily':                'one',
  'GET parentReport/:studentId':         'one',
  'GET studentHistory/:studentId':       'one',
  'GET studentHistory/:studentId/export': 'one',
  'GET webActivity/':                   'list',
  'GET webActivity/export':             'list',
  'POST liveView/:studentId/start':      'one',
  'POST liveView/:studentId/stop':       'one',
  'POST liveView/:studentId/frame':      'one',
  'GET classes/':                        'list',
  'GET classes/students':                'list',
  'GET classes/:id':                     'one',
  'GET classes/:id/check-site':          'one',
  'GET classes/:id/lessons':             'one',
  'GET classes/:id/live':                'one',
  'GET classes/:id/timelines':           'one',
  'GET pictureExceptions/class/:id':     'one',
  'GET chat/admin/messages':             'list',
  'GET macAppUse/summary':               'list',
  'GET macAppUse/timeline':              'list',
  'GET dns/summary':                     'list',
  'GET reports/types':                   'kinds of reports, no people',
  'GET reports/history':                 'list',
  'POST reports/generate':               'one',
  'GET reports/:id/download':            'one',
};

const routers = fs.readdirSync(path.join(__dirname, '../src/routes')).filter(f => f.endsWith('.js')).map(f => f.slice(0, -3));
function guarded() {
  return routers.flatMap(file => {
    const router = require(`../src/routes/${file}`), guards = [], found = [];
    for (const layer of router.stack || []) {
      if (!layer.route) { guards.push(layer.handle); continue; }
      for (const method of Object.keys(layer.route.methods)) {
        const access = [...guards, ...layer.route.stack.map(l => l.handle)].map(h => h.access).filter(Boolean);
        found.push({ file, method: method.toUpperCase(), path: layer.route.path, name: `${method.toUpperCase()} ${file}${layer.route.path}`, access });
      }
    }
    return found;
  });
}

test('every route for limited roles is on the list above', () => {
  const open = guarded().filter(r => r.access.some(a => a.places));
  assert.deepEqual(open.map(r => r.name).sort(), Object.keys(ROUTES).sort());
  // Nothing else may ask a limited role for a permission that can't be limited.
  const used = new Set(open.flatMap(r => r.access.filter(a => a.places).flatMap(a => a.resolve(r.method, r.path))));
  // These two are looked at inside the handlers: services/classReach.js and the
  // conversation in routes/chat.js.
  used.add('any_class.edit').add('chat_audit.delete');
  for (const area of AREAS.values()) {
    for (const action of area.places || []) assert.ok(used.has(`${area.key}.${action}`), `${area.key}.${action} can be limited, but no route knows about it`);
  }
});

const tag = `pl${Date.now().toString(36)}`;
const P = {};
const roleIds = [];
let turn, base, server, query, redis, jwt, config, places, events;

const insert = async (table, row) => (await query(
  `INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`)}) RETURNING *`, Object.values(row))).rows[0];

async function person(name, role, ou, school) {
  const row = await insert('users', { email: `${name}.${tag}@example.org`, full_name: `${name} ${tag}`, role, google_ou: ou || null, google_id: `${tag}-${name}` });
  P[name] = row;
  if (school) await insert('user_schools', { user_id: row.id, school_id: school.id, source: 'manual' });
  return row;
}

async function call(who, method, url, body) {
  const p = P[who];
  const token = jwt.sign({ userId: p.id, email: p.email, role: p.role }, config.jwt.secret);
  const res = await fetch(base + url, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}

async function newRole(name, permissions) {
  const role = await insert('custom_roles', { name: `${name} ${tag}` });
  roleIds.push(role.id);
  for (const p of permissions) await insert('custom_role_permissions', { role_id: role.id, permission_key: p });
  return role.id;
}
const setRoles = (who, role, roles, limits) => call('boss', 'PUT', `/users/${P[who].id}/roles`, { role, role_ids: roles, limits });

async function classOf(name) {
  const cls = await insert('classes', { name: `${name} class ${tag}`, teacher_id: P.teacher.id, school_id: (name.startsWith('high') ? P.High : P.Middle).id });
  await insert('class_members', { class_id: cls.id, student_id: P[name].id });
  return cls;
}

// Everything there is about one student, as it is now. Made again for each test.
// The requests count as emailed, because other test files look at those emails.
async function dataAbout(name) {
  const s = P[name], cls = await classOf(name);
  const thread = await insert('chat_threads', { type: 'direct', class_id: cls.id, created_by: P.teacher.id });
  await insert('chat_thread_members', { thread_id: thread.id, user_id: s.id, role: 'student' });
  await insert('chat_thread_members', { thread_id: thread.id, user_id: P.teacher.id, role: 'teacher' });
  await query(`INSERT INTO app_use (day, serial_number, console_user, app_id, app_name, user_id, seconds, in_front)
    VALUES (CURRENT_DATE, $1, 'x', $2, $2, $3, 60, tstzmultirange(tstzrange(NOW() - INTERVAL '1 minute', NOW()))) ON CONFLICT DO NOTHING`, [`${tag}-${name}`, `${name}-app`, s.id]);
  await insert('dns_logs', { user_id: s.id, domain: `${name}-${tag}.example.org`, action: 'blocked', block_reason: `${name}-reason` });
  return {
    student: s, cls, thread,
    message: await insert('chat_messages', { thread_id: thread.id, sender_id: s.id, body: `${name} says hello`, attachment_path: `${tag}-${name}.txt`, attachment_name: `${name}.txt` }),
    session: await insert('classpulse_sessions', { teacher_id: P.teacher.id, class_id: cls.id, join_code: `${name}${Math.random().toString(36).slice(2, 8)}` }),
    shot: await insert('screenshots', { student_id: s.id, url: `https://${name}.example.org/`, trigger: 'risky_category', file_path: `${tag}/${name}.jpg` }),
    bypass: await insert('filter_bypass_alerts', { student_id: s.id, device_key: `${tag}-${name}`, status: 'open' }),
    chat: await insert('ai_conversations', { user_id: s.id, audience: 'student', service: 'chatgpt', client_key: `${tag}-${name}`, status: 'new', level: 'urgent' }),
    visit: await insert('browser_history', { user_id: s.id, url: `https://${name}-${tag}.example.org/` }),
    ask: await insert('unblock_requests', { domain: `${name}-${tag}.example.org`, student_id: s.id, emailed_at: new Date() }),
    classAsk: await insert('unblock_requests', { domain: `class-${name}-${tag}.example.org`, student_id: P.teacher.id, class_id: cls.id, emailed_at: new Date() }),
    opened: await insert('site_access', { student_id: s.id, host: `open-${name}-${tag}.example.org` }),
    boxAsk: await insert('penalty_box_requests', { student_id: s.id, requested_by: P.teacher.id, reason: 'Games', emailed_at: new Date() }),
    box: await insert('penalty_box', { student_id: P[`${name}2`].id, placed_by: P.teacher.id, reason: 'Games' }),
    lock: await insert('screen_lock_history', { student_id: s.id, staff_id: P.teacher.id }),
    time: await insert('screen_time_intervals', { student_id: s.id, started_at: new Date(Date.now() - 600_000), ended_at: new Date(Date.now() - 300_000), last_heartbeat_at: new Date(Date.now() - 300_000), source: 'chrome' }),
  };
}

before(async () => {
  if (!HAS_DB) return;
  const db = require('../src/db');
  ({ query } = db);
  // Checking a website for a class keeps the network's policy in Redis for a while, so
  // take turns with the tests that change that policy.
  turn = await db.pool.connect();
  await turn.query(`SELECT pg_advisory_lock(hashtext('test:policy_inheritance'))`);
  redis  = require('../src/redis');
  jwt    = require('jsonwebtoken');
  config = require('../src/config');
  places = require('../src/services/places');
  events = require('../src/events');
  const express = require('express');
  const app = express();
  app.use(express.json());
  for (const file of routers) { const r = require(`../src/routes/${file}`); if (r.stack) app.use(`/${file}`, r); }
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;

  P.High   = await insert('schools', { name: `High ${tag}`, ou_prefixes: [`/${tag}/High`] });
  P.Middle = await insert('schools', { name: `Middle ${tag}`, ou_prefixes: [`/${tag}/Middle`] });
  await person('boss', 'superadmin');
  await person('district', 'admin');
  await person('teacher', 'teacher');
  await person('high', 'student', `/${tag}/High/9`, P.High);
  await person('high2', 'student', `/${tag}/High/10`, P.High);
  await person('middle', 'student', `/${tag}/Middle/6`, P.Middle);
  await person('middle2', 'student', `/${tag}/Middle/7`, P.Middle);
  await person('highstaff', 'teacher', `/${tag}/High/Staff`, P.High);
  await person('middlestaff', 'teacher', `/${tag}/Middle/Staff`, P.Middle);
  await person('sneaky', 'student', `/${tag}/Highlands`);
  await person('nowhere', 'student');
  for (const name of ['bySchool', 'byOu', 'union', 'gone', 'mixed']) await person(name, 'staff');
  const every = [...AREAS.values()].flatMap(a => a.actions.map(x => `${a.key}.${x}`));
  P.all  = await newRole('Everything', every);
  P.view = await newRole('Box viewer', ['penalty_box_requests.view']);
  for (const [who, limit] of [['bySchool', { schools: [P.High.id] }], ['byOu', { ous: [`/${tag}/High`] }], ['gone', { schools: [P.High.id] }]]) {
    const saved = await setRoles(who, 'staff', [P.all], { [P.all]: limit });
    assert.equal(saved.status, 200, saved.text);
  }
});

after(async () => {
  if (!HAS_DB) return;
  const ids = Object.values(P).filter(p => p.email).map(p => p.id);
  for (const [t, c] of [['site_access', 'student_id'], ['unblock_requests', 'student_id'], ['penalty_box_requests', 'student_id'], ['penalty_box', 'student_id'],
    ['ai_conversations', 'user_id'], ['filter_bypass_alerts', 'student_id'], ['screenshots', 'student_id'], ['browser_history', 'user_id'], ['lesson_sessions', 'teacher_id'], ['classes', 'teacher_id']]) {
    await query(`DELETE FROM ${t} WHERE ${c} = ANY($1)`, [ids]);
  }
  await query('UPDATE users SET is_active = false WHERE id = ANY($1)', [ids]);
  await query('DELETE FROM custom_roles WHERE id = ANY($1)', [roleIds]);
  await query('DELETE FROM schools WHERE name LIKE $1', [`%${tag}`]);
  await turn.query(`SELECT pg_advisory_unlock(hashtext('test:policy_inheritance'))`);
  turn.release();
  server.close();
});

for (const who of ['bySchool', 'byOu']) {
  test(`a High School administrator can't reach a Middle School student (${who})`, options, async () => {
    const [high, middle] = [await dataAbout('high'), await dataAbout('middle')];
    await redis.del(`access:${P[who].id}`);
    const m = middle.student.id, asked = new Set();
    const go = (route, method, url, body) => { assert.ok(route in ROUTES, route); asked.add(route); return call(who, method, url, body); };

    const { rows: [{ today }] } = await query('SELECT CURRENT_DATE::text AS today');
    // Lists: High is in them, Middle isn't, by name, id or address.
    const lists = {
      'GET users/': '/users?limit=500', 'GET penaltyBox/': '/penaltyBox', 'GET penaltyBox/requests': '/penaltyBox/requests',
      'GET unblockRequests/': '/unblockRequests?limit=200', 'GET unblockRequests/open': '/unblockRequests/open', 'GET filterBypass/': '/filterBypass',
      'GET extension/browser-history': '/extension/browser-history', 'GET extension/screenshots': '/extension/screenshots',
      'GET aiChats/': '/aiChats?limit=200', 'GET lockHistory/': '/lockHistory', 'GET lockHistory/export.csv': '/lockHistory/export.csv',
      'GET screenTime/summary': '/screenTime/summary?limit=200', 'GET unblockRequests/targets': `/unblockRequests/targets?target=student&search=${tag}`,
      'GET classes/': '/classes', 'GET classes/students': `/classes/students?search=${tag}`, 'GET chat/admin/messages': '/chat/admin/messages',
      'GET macAppUse/summary': `/macAppUse/summary?from=${today}&to=${today}`, 'GET dns/summary': '/dns/summary',
    };
    for (const [route, url] of Object.entries(lists)) {
      const { status, text } = await go(route, 'GET', url);
      assert.equal(status, 200, `${route}: ${text}`);
      assert.match(text, /high/i, `${route} shows their own students`);
      assert.doesNotMatch(text, /middle|sneaky|nowhere/i, `${route} shows a student of another school`);
      // Asking for the student by id or name doesn't help either.
      const more = await call(who, 'GET', `${url}${url.includes('?') ? '&' : '?'}student_id=${m}&school_id=${P.Middle.id}&person=middle&student=middle&google_ou=/${tag}/Middle`);
      assert.doesNotMatch(more.text, /middle/i, `${route} with a filter`);
    }
    const classes = await call(who, 'GET', `/unblockRequests/targets?target=class&search=${tag}`);
    assert.match(classes.text, /high class/); assert.doesNotMatch(classes.text, /middle/);
    assert.deepEqual((await call(who, 'GET', '/unblockRequests/targets?target=group&search=')).body, []);
    // Counts are the same as the lists.
    const count = async (route, url) => (await go(route, 'GET', url)).body;
    assert.equal((await count('GET penaltyBox/requests/pending-count', '/penaltyBox/requests/pending-count')).count, 1);
    const waiting = await count('GET unblockRequests/pending-count', '/unblockRequests/pending-count');
    assert.equal(Number(waiting.count ?? waiting.pending), 2);
    assert.equal((await count('GET aiChats/waiting-count', '/aiChats/waiting-count')).count, 1);
    // Urgent ones nobody has started on: ids only.
    const { rows: [far, near] } = await query(
      `INSERT INTO screenshots (student_id, url, trigger, alerted_at) VALUES ($1, 'https://example.org/', 'concern', NOW()), ($2, 'https://example.org/', 'concern', NOW()) RETURNING id`, [m, high.student.id]);
    const { ids } = await count('GET extension/urgent-waiting', '/extension/urgent-waiting');
    assert.deepEqual([ids.includes(far.id), ids.includes(near.id)], [false, true]);
    await query('DELETE FROM screenshots WHERE id = ANY($1)', [[far.id, near.id]]);
    assert.equal((await go('GET accountTypes/', 'GET', '/accountTypes')).status, 200);
    assert.equal((await go('GET aiChats/services', 'GET', '/aiChats/services')).status, 200);

    const when = d => go('GET macAppUse/timeline', 'GET', `/macAppUse/timeline?day=${today}&student_id=${d.student.id}`);
    assert.equal((await when(middle)).text, '[]');
    assert.match((await when(high)).text, /high-app/);
    const dash = (await call(who, 'GET', '/dns/summary')).body;
    const { rows: [{ n }] } = await query(`SELECT COUNT(*)::int AS n FROM dns_logs WHERE user_id = ANY($1)`, [[P.high.id, P.high2.id]]);
    assert.deepEqual([dash.total, dash.blocked, dash.cache_hit_rate], [n, n, null]);

    // Reports: only about their own people, and only the ones they made themselves.
    assert.deepEqual((await go('GET reports/types', 'GET', '/reports/types')).body.map(t => t.key), ['dns_filtering', 'classpulse_session']);
    for (const type of ['ipam_utilization', 'device_fleet_health', 'infoseciq_awareness']) assert.equal((await call(who, 'POST', '/reports/generate', { type })).status, 403);
    assert.equal((await call('boss', 'POST', '/reports/generate', { type: 'dns_filtering' })).status, 200);
    assert.equal((await call(who, 'POST', '/reports/generate', { type: 'dns_filtering' })).status, 200);
    const { body: history } = await go('GET reports/history', 'GET', '/reports/history');
    assert.deepEqual(history.map(r => [r.generated_by_name, r.summary.total_queries]), [[P[who].full_name, n]]);
    const { rows: [theirs] } = await query('SELECT id FROM generated_reports WHERE generated_by = $1 ORDER BY generated_at DESC LIMIT 1', [P.boss.id]);
    assert.equal((await go('GET reports/:id/download', 'GET', `/reports/${theirs.id}/download`)).status, 404);
    assert.equal((await call(who, 'GET', `/reports/${history[0].id}/download`)).status, 200);

    // Top sites, searches and videos. More about them in webActivity.test.js.
    for (const [route, url] of [['GET webActivity/', '/webActivity?kind=sites'], ['GET webActivity/export', '/webActivity/export?format=csv']]) {
      const { status, text } = await go(route, 'GET', `${url}&from=${today}&to=${today}`);
      assert.equal(status, 200, `${route}: ${text}`);
      assert.doesNotMatch(text, /middle|sneaky|nowhere/i, route);
    }

    // How staff use ClassGuard: only the staff of High.
    for (const [route, url] of [['GET analytics/usage', '/analytics/usage?days=7'], ['GET analytics/usage/people', '/analytics/usage/people?days=7'], ['GET analytics/usage/export.csv', '/analytics/usage/export.csv?tab=people']]) {
      for (const more of ['', `&school=${P.Middle.id}`]) {
        const { status, text } = await go(route, 'GET', url + more);
        assert.equal(status, 200, `${route}: ${text}`);
        assert.doesNotMatch(text, /middle|nowhere/i, route);
        if (route === 'GET analytics/usage') assert.equal(JSON.parse(text).staff, more ? 0 : 1);
        else assert.equal(/highstaff/.test(text), !more, route);
      }
    }

    // One student at a time: refused for Middle, and the same call is fine for High.
    const student = { target: 'student', duration: '1h', status: 'approved' };
    const one = [
      ['GET users/:id', d => `/users/${d.student.id}`],
      ['GET users/:id/effective-policy', d => `/users/${d.student.id}/effective-policy`],
      ['GET parentReport/:studentId', d => `/parentReport/${d.student.id}`],
      ['GET studentHistory/:studentId', d => `/studentHistory/${d.student.id}?from=${today}&to=${today}`],
      ['GET studentHistory/:studentId/export', d => `/studentHistory/${d.student.id}/export?from=${today}&to=${today}&format=csv`],
      ['GET screenTime/daily', d => `/screenTime/daily?student_id=${d.student.id}`],
      ['GET aiChats/:id', d => `/aiChats/${d.chat.id}`],
      ['PATCH aiChats/:id', d => `/aiChats/${d.chat.id}`, { status: 'resolved' }],
      ['DELETE aiChats/:id', d => `/aiChats/${d.chat.id}`],
      ['GET extension/screenshots/:id/image', d => `/extension/screenshots/${d.shot.id}/image`],
      ['GET extension/screenshots/:id/matches', d => `/extension/screenshots/${d.shot.id}/matches`],
      ['GET extension/screenshots/:id/history', d => `/extension/screenshots/${d.shot.id}/history`],
      ['PATCH extension/screenshots/:id', d => `/extension/screenshots/${d.shot.id}`, { status: 'resolved' }],
      ['POST extension/request-screenshot', () => '/extension/request-screenshot', d => ({ student_id: d.student.id })],
      ['POST liveView/:studentId/start', d => `/liveView/${d.student.id}/start`, {}],
      ['POST liveView/:studentId/frame', d => `/liveView/${d.student.id}/frame`, {}],
      ['POST liveView/:studentId/stop', d => `/liveView/${d.student.id}/stop`, {}],
      ['POST filterBypass/:id/resolve', d => `/filterBypass/${d.bypass.id}/resolve`, {}],
      ['GET unblockRequests/reach', d => `/unblockRequests/reach?target=student&ids=${d.student.id}`],
      ['GET unblockRequests/reach', d => `/unblockRequests/reach?target=class&ids=${d.cls.id}`],
      ['PATCH unblockRequests/:id', d => `/unblockRequests/${d.classAsk.id}`, d => ({ ...student, target: 'class', target_id: d.cls.id })],
      ['PATCH unblockRequests/:id', d => `/unblockRequests/${d.ask.id}`, d => ({ ...student, target_id: d.student.id })],
      ['DELETE unblockRequests/open/:id', d => `/unblockRequests/open/${d.opened.id}`],
      ['POST penaltyBox/:studentId/allow-request', (_d, n) => `/penaltyBox/${P[`${n}2`].id}/allow-request`, { domain: `allow-${who}-${tag}.example.org` }],
      ['DELETE penaltyBox/:studentId', (_d, n) => `/penaltyBox/${P[`${n}2`].id}`],
      ['PATCH penaltyBox/requests/:id', d => `/penaltyBox/requests/${d.boxAsk.id}`, { status: 'approved' }],
      ['DELETE penaltyBox/:studentId', d => `/penaltyBox/${d.student.id}`, undefined, 'after the request'],
      ['GET classes/:id', d => `/classes/${d.cls.id}`],
      ['GET classes/:id/check-site', d => `/classes/${d.cls.id}/check-site?site=example.org`],
      ['GET classes/:id/lessons', d => `/classes/${d.cls.id}/lessons`],
      ['GET classes/:id/live', d => `/classes/${d.cls.id}/live`],
      ['GET classes/:id/timelines', d => `/classes/${d.cls.id}/timelines`],
      ['GET pictureExceptions/class/:id', d => `/pictureExceptions/class/${d.cls.id}`],
      ['POST reports/generate', () => '/reports/generate', d => ({ type: 'classpulse_session', session_id: d.session.id })],
      ['POST penaltyBox/', () => '/penaltyBox', d => ({ student_id: d.student.id, reason: 'x' })],
    ];
    for (const [route, url, body, note] of one) {
      const args = (d, n) => [route, route.split(' ')[0], url(d, n), typeof body === 'function' ? body(d) : body];
      const no = await go(...args(middle, 'middle'));
      assert.ok([403, 404].includes(no.status), `${route} for a Middle School student: ${no.status} ${no.text}`);
      assert.doesNotMatch(no.text, /middle/i, route);
      const yes = await go(...args(high, 'high'));
      // No picture on disk, and nobody online to ask for a screen.
      const fine = route.includes('/image') || route.includes('request-screenshot') || route.startsWith('POST liveView') ? yes.status !== 403 : yes.status < 300;
      assert.ok(fine, `${route} for a High School student${note ? ` ${note}` : ''}: ${yes.status} ${yes.text}`);
    }
    await query('UPDATE users SET is_active = false WHERE id = ANY($1)', [[P.high2.id, P.middle2.id]]);
    assert.ok([403, 404].includes((await go('POST users/:id/turn-on', 'POST', `/users/${P.middle2.id}/turn-on`, {})).status));
    assert.equal((await go('POST users/:id/turn-on', 'POST', `/users/${P.high2.id}/turn-on`, {})).status, 200);
    await query('UPDATE users SET is_active = true WHERE id = ANY($1)', [[P.high2.id, P.middle2.id]]);
    assert.deepEqual(Object.keys(ROUTES).filter(r => !asked.has(r)), [], 'routes without a check in this test');

    // An open request can't be used to open a site for someone else or for everyone.
    const again = await insert('unblock_requests', { domain: `again-${who}-${tag}.example.org`, student_id: P.high.id });
    const tries = [{ target_id: m }, { target: 'class', target_id: middle.cls.id }, { target_ids: [P.high.id, m] },
      { target: 'group', target_id: high.cls.id }, { target: 'policy', target_ids: [high.cls.id] }, { target: 'district' }, { target: 'constructor', target_id: P.high.id }];
    for (const t of tries) assert.equal((await call(who, 'PATCH', `/unblockRequests/${again.id}`, { ...student, ...t })).status, 403, JSON.stringify(t));

    // Nothing of Middle's changed.
    const { rows: [left] } = await query(`SELECT
      (SELECT status FROM screenshots WHERE id = $1) AS shot, (SELECT status FROM unblock_requests WHERE id = $2) AS ask,
      (SELECT status FROM ai_conversations WHERE id = $3) AS chat, (SELECT status FROM penalty_box_requests WHERE id = $4) AS box_ask,
      (SELECT released_at FROM penalty_box WHERE id = $5) AS released, (SELECT count(*)::int FROM site_access WHERE id = $6) AS opened`,
    [middle.shot.id, middle.ask.id, middle.chat.id, middle.boxAsk.id, middle.box.id, middle.opened.id]);
    assert.deepEqual(left, { shot: middle.shot.status, ask: 'pending', chat: 'new', box_ask: 'pending', released: null, opened: 1 });
    await query('DELETE FROM penalty_box_requests WHERE student_id = ANY($1)', [[P.high.id, P.middle.id]]);
    await query('DELETE FROM penalty_box WHERE student_id = ANY($1)', [[P.high.id, P.middle.id, P.high2.id, P.middle2.id]]);
    for (const t of ['unblock_requests', 'site_access', 'screen_lock_history']) await query(`DELETE FROM ${t} WHERE student_id = ANY($1)`, [[P.high.id, P.middle.id, P.high2.id, P.middle2.id, P.teacher.id]]);
    await query('DELETE FROM ai_conversations WHERE user_id = ANY($1)', [[P.high.id, P.middle.id]]);
    await query('DELETE FROM filter_bypass_alerts WHERE student_id = ANY($1)', [[P.high.id, P.middle.id]]);
  });
}

test('a limited auditor reads and hides only conversations where every student is in their schools', options, async () => {
  const [high, middle] = [await dataAbout('high'), await dataAbout('middle')];
  const file = d => call('bySchool', 'GET', `/chat/messages/${d.message.id}/attachment`);
  const hide = d => call('bySchool', 'DELETE', `/chat/messages/${d.message.id}`);
  assert.equal((await file(middle)).status, 403); assert.equal((await hide(middle)).status, 403);
  assert.equal((await file(high)).status, 404, 'allowed, but there is no such file on disk');
  // With a Middle School student in the same conversation it is about them too.
  await insert('chat_thread_members', { thread_id: high.thread.id, user_id: P.middle.id, role: 'student' });
  assert.doesNotMatch((await call('bySchool', 'GET', '/chat/admin/messages')).text, new RegExp(high.message.id));
  assert.equal((await hide(high)).status, 403);
  await query(`UPDATE chat_thread_members SET role = 'teacher' WHERE thread_id = $1 AND user_id = $2`, [high.thread.id, P.middle.id]);
  assert.equal((await hide(high)).status, 200);
});

test('a student of another school is reached in a class of the chosen school, and nowhere else', options, async () => {
  const [here, there] = [await classOf('high'), await classOf('middle')];
  const start = who => call(who, 'POST', `/liveView/${P.middle.id}/start`, {}).then(r => r.status);
  for (const who of ['bySchool', 'byOu']) assert.equal(await start(who), 403, who);
  await insert('class_members', { class_id: here.id, student_id: P.middle.id });
  assert.notEqual(await start('bySchool'), 403);
  assert.equal(await start('byOu'), 403, 'a class with other students isn\'t a class of the OU');
  assert.equal((await call('bySchool', 'POST', '/extension/request-screenshot', { student_id: P.middle.id })).status, 403, 'saved pictures stay with their own school');
  assert.equal((await call('bySchool', 'GET', `/users/${P.middle.id}`)).status, 404);

  // A test belongs to the class it was given in.
  const tests = async classId => {
    await query(`UPDATE lockdown_sessions SET status = 'ended' WHERE student_id = $1`, [P.middle.id]);
    const t = await insert('lockdown_sessions', { student_id: P.middle.id, teacher_id: P.teacher.id, class_id: classId, target_url: 'https://example.org' });
    const listed = (await call('bySchool', 'GET', '/lockdown/active')).body.some(x => x.id === t.id);
    return [listed, (await call('bySchool', 'GET', `/lockdown/${t.id}/events`)).status, (await call('bySchool', 'DELETE', `/lockdown/${t.id}`)).status];
  };
  assert.deepEqual(await tests(there.id), [false, 403, 403]);
  assert.deepEqual(await tests(null), [false, 403, 403]);
  assert.deepEqual(await tests(here.id), [true, 200, 200]);
  await query('UPDATE classes SET archived_at = NOW() WHERE id = $1', [here.id]);
  assert.equal(await start('bySchool'), 403, 'an archived class');
});

test('people whose roles have no limit read chats and tests as before', options, async () => {
  await person('colleague', 'teacher');
  await person('wholeDistrict', 'staff');
  await setRoles('wholeDistrict', 'staff', [P.all]);
  const cls = await classOf('middle');
  const thread = await insert('chat_threads', { type: 'direct', class_id: cls.id, created_by: P.teacher.id });
  for (const [who, role] of [['middle', 'student'], ['teacher', 'teacher']]) await insert('chat_thread_members', { thread_id: thread.id, user_id: P[who].id, role });
  const message = sender => insert('chat_messages', { thread_id: thread.id, sender_id: P[sender].id, body: 'x', attachment_path: `${tag}.txt`, attachment_name: 'x.txt' });
  const shared = await message('teacher');
  const file = async who => (await call(who, 'GET', `/chat/messages/${shared.id}/attachment`)).status;
  for (const who of ['boss', 'wholeDistrict', 'teacher', 'middle']) assert.equal(await file(who), 404, `${who} may, but there is no such file on disk`);
  for (const who of ['colleague', 'high']) assert.equal(await file(who), 403, who);
  assert.equal((await call('colleague', 'DELETE', `/chat/messages/${shared.id}`)).status, 403);
  for (const who of ['teacher', 'boss', 'wholeDistrict']) assert.equal((await call(who, 'DELETE', `/chat/messages/${(await message('teacher')).id}`)).status, 200, who);

  const locked = await insert('lockdown_sessions', { student_id: P.middle2.id, teacher_id: P.teacher.id, target_url: 'https://example.org' });
  const events_ = async who => (await call(who, 'GET', `/lockdown/${locked.id}/events`)).status;
  assert.deepEqual([await events_('teacher'), await events_('boss'), await events_('colleague')], [200, 200, 403]);
  assert.equal((await call('colleague', 'DELETE', `/lockdown/${locked.id}`)).status, 403);
  assert.equal((await call('teacher', 'DELETE', `/lockdown/${locked.id}`)).status, 200);
});

test('a limited role opens no other page, whatever the role holds', options, async () => {
  const closed = guarded().filter(r => r.method === 'GET' && r.access.some(a => a.resolve && !a.places));
  const classroom = [...AREAS.values()].filter(a => a.section === 'Classroom').map(a => a.key);
  const checked = closed.filter(r => !r.access.some(a => a.resolve?.(r.method, r.path).some(p => classroom.includes(p.split('.')[0]))));
  assert.ok(checked.length > 100);
  const wrong = [];
  for (let i = 0; i < checked.length; i += 20) {
    await Promise.all(checked.slice(i, i + 20).map(async r => {
      const { status } = await call('bySchool', 'GET', `/${r.file}${r.path.replace(/:\w+(\([^)]*\))?\??/g, P.middle.id)}`);
      // These look an address up before anything else, and say nothing about it.
      if (status === 404 && r.file === 'dhcpv6') return;
      if (status !== 403) wrong.push(`${r.name}: ${status}`);
    }));
  }
  assert.deepEqual(wrong, []);
  const { body: me } = await call('bySchool', 'GET', '/auth/me');
  assert.ok(me.limited.includes('screenshots.view') && !me.permissions.includes('screenshots.view'));
  assert.deepEqual(me.covers, [`High ${tag}`]);
  // The list of schools to filter by has only theirs, also for a role limited to an OU.
  for (const who of ['bySchool', 'byOu']) {
    const { body: schools } = await call(who, 'GET', '/schools?for=users.view');
    assert.deepEqual(schools.map(s => s.name), [`High ${tag}`], who);
  }
});

test('places of several roles add together, and a role without a limit wins for what it gives', options, async () => {
  const other = await newRole('Shots', ['screenshots.view', 'users.view']);
  assert.equal((await setRoles('union', 'staff', [P.all, other], { [P.all]: { schools: [P.High.id] }, [other]: { ous: [`/${tag}/Middle`] } })).status, 200);
  const status = async id => (await call('union', 'GET', `/users/${id}`)).status;
  assert.deepEqual([await status(P.high.id), await status(P.middle.id), await status(P.sneaky.id)], [200, 200, 404]);
  assert.equal((await call('union', 'GET', `/parentReport/${P.middle.id}`)).status, 403, 'only the first role gives reports');

  // Leaving the limits out keeps them, and null makes it the whole district.
  await setRoles('union', 'staff', [P.all, other]);
  assert.equal(await status(P.sneaky.id), 404);
  await setRoles('union', 'staff', [P.all, other], { [other]: null });
  assert.equal(await status(P.sneaky.id), 200);
  assert.equal((await call('union', 'GET', `/parentReport/${P.middle.id}`)).status, 403);
  // A role that is taken away and given again starts without the old limit in the list.
  await setRoles('union', 'staff', []);
  assert.deepEqual(await places.limitsFor([P.union.id]), {});
});

test('the Admin role itself can be limited, and is kept apart from the classes someone teaches', options, async () => {
  const { rows: [admin] } = await query(`SELECT id FROM custom_roles WHERE base_role = 'admin'`);
  assert.equal((await setRoles('district', 'admin', [], { [admin.id]: { schools: [P.High.id] } })).status, 200);
  const { rows: [before_] } = await query('SELECT 1 FROM role_limits WHERE user_id = $1', [P.district.id]);
  assert.ok(before_);
  const list = await call('district', 'GET', `/users?search=${tag}&limit=500`);
  assert.match(list.text, /high/); assert.doesNotMatch(list.text, /middle\./);
  const cls = await insert('classes', { name: `own ${tag}`, teacher_id: P.district.id });
  await insert('class_staff', { class_id: cls.id, user_id: P.district.id }).catch(() => {});
  await insert('class_members', { class_id: cls.id, student_id: P.middle.id });
  await insert('penalty_box', { student_id: P.middle.id, placed_by: P.boss.id });
  await insert('penalty_box', { student_id: P.nowhere.id, placed_by: P.boss.id });
  const box = await call('district', 'GET', '/penaltyBox');
  assert.match(box.text, /middle/, 'a student of their own class'); assert.doesNotMatch(box.text, /nowhere/);

  // Another role that sees every class doesn't widen the limited one.
  const classes = await newRole('All classes', ['classes.view', 'any_class.edit']);
  await setRoles('district', 'admin', [classes]);
  assert.doesNotMatch((await call('district', 'GET', '/penaltyBox')).text, /nowhere/);
  assert.equal((await call('district', 'DELETE', `/penaltyBox/${P.nowhere.id}`)).status, 403);
  await query('DELETE FROM classes WHERE id = $1', [cls.id]);
  await setRoles('district', 'admin', [], { [admin.id]: null });
  assert.match((await call('district', 'GET', '/penaltyBox')).text, /nowhere/, 'without a limit everything is as before');
  await query('DELETE FROM penalty_box WHERE student_id = ANY($1)', [[P.middle.id, P.nowhere.id]]);
});

test('a deleted school covers nobody, and super admins are told', options, async () => {
  const school = await insert('schools', { name: `Closing ${tag}` });
  await insert('user_schools', { user_id: P.nowhere.id, school_id: school.id, source: 'manual' });
  await setRoles('gone', 'staff', [P.all], { [P.all]: { schools: [school.id], ous: [`/${tag}/Nothing`] } });
  assert.equal((await call('gone', 'GET', `/users/${P.nowhere.id}`)).status, 200);
  await query('UPDATE schools SET is_active = false WHERE id = $1', [school.id]);
  assert.equal((await call('gone', 'GET', `/users/${P.nowhere.id}`)).status, 404, 'archived');
  await query('DELETE FROM schools WHERE id = $1', [school.id]);
  const { body } = await call('gone', 'GET', `/users?search=${tag}`);
  assert.equal(body.total, 0);
  const { body: lost } = await call('boss', 'GET', '/users/places/lost');
  assert.deepEqual(lost.filter(l => l.id === P.gone.id).map(l => l.places), [[`/${tag}/Nothing`, `Closing ${tag}`]]);
  assert.equal(lost.filter(l => l.id === P.bySchool.id).length, 0);
});

test('only super admins set places, and only places that exist', options, async () => {
  assert.equal((await call('bySchool', 'PUT', `/users/${P.bySchool.id}/roles`, { role: 'staff', role_ids: [P.all], limits: { [P.all]: null } })).status, 403);
  for (const url of ['/users/places/choices', '/users/places/lost']) assert.equal((await call('bySchool', 'GET', url)).status, 403);
  for (const limit of [{}, { schools: [] }, { schools: [P.high.id] }, { schools: 'x' }, { ous: ['/'] }, { ous: [''] }, { ous: [5] }, 'x']) {
    assert.equal((await setRoles('mixed', 'staff', [P.view], { [P.view]: limit })).status, 400, JSON.stringify(limit));
  }
  assert.equal((await setRoles('mixed', 'staff', [P.view], { [P.all]: { schools: [P.High.id] } })).status, 400, 'a role they don\'t have');
  assert.equal((await setRoles('mixed', 'staff', [P.view], { [P.view]: { ous: [`/${tag}/High/`] } })).status, 200);
  const { rows: [entry] } = await query(`SELECT details FROM audit_log WHERE action = 'user_roles_changed' AND target_id::text = $1 ORDER BY created_at DESC LIMIT 1`, [P.mixed.id]);
  assert.deepEqual(entry.details.limits, { [P.view]: [`/${tag}/High`] });
  const { body: choices } = await call('boss', 'GET', '/users/places/choices');
  assert.equal(choices.ous.find(o => o.path === `/${tag}/High`).students, 2);
  assert.equal(choices.schools.find(s => s.id === P.High.id).students, 2);
});

test('a new local user can start out limited', options, async () => {
  const { rows: [admin] } = await query(`SELECT id FROM custom_roles WHERE base_role = 'admin'`);
  const add = (role, limits) => call('boss', 'POST', '/users', { email: `new.${tag}@example.org`, password: 'long-enough-1', fullName: `New ${tag}`, role, limits });
  assert.equal((await add('teacher', { [admin.id]: { schools: [P.High.id] } })).status, 400);
  const made = await add('admin', { [admin.id]: { schools: [P.High.id] } });
  assert.equal(made.status, 201, made.text);
  P.fresh = made.body;
  assert.equal((await call('fresh', 'GET', `/users/${P.high.id}`)).status, 200);
  assert.equal((await call('fresh', 'GET', `/users/${P.middle.id}`)).status, 404);
});

test('live notices follow the same places', options, async () => {
  const io = new EventEmitter();
  const sockets = [];
  const inRoom = rooms => sockets.filter(s => [rooms].flat().some(r => s.rooms.has(r)));
  const target = (rooms, except) => ({
    emit: (event, data) => inRoom(rooms).filter(s => !except || !s.rooms.has(except)).forEach(s => s.emit(event, data)),
    except: room => target(rooms, room), fetchSockets: async () => inRoom(rooms),
  });
  io.to = io.in = rooms => target(rooms);
  let admit;
  io.use = fn => { admit = fn; };
  require('../src/sockets')(io);
  const connect = async who => {
    const p = P[who], s = { heard: [], on: {}, rooms: new Set(), handshake: { auth: { token: jwt.sign({ userId: p.id, role: p.role }, config.jwt.secret) } } };
    s.join = r => [r].flat().forEach(x => s.rooms.add(x)); s.leave = r => s.rooms.delete(r);
    s.emit = (event, data) => s.heard.push([event, data]);
    const handlers = s.on; s.on = (event, fn) => { handlers[event] = fn; }; s.send = (event, ...a) => handlers[event](...a);
    await new Promise((ok, no) => admit(s, err => (err ? no(err) : ok())));
    sockets.push(s); io.emit('connection', s);
    return s;
  };
  await setRoles('union', 'staff', [P.all]);
  const [limited, all] = [await connect('bySchool'), await connect('union')];
  const ask = async id => (await insert('unblock_requests', { domain: `live-${id.slice(0, 8)}.example.org`, student_id: id })).id;
  const say = {
    'unblock:requested': async id => ({ id: await ask(id) }), 'penalty:requested': async id => ({ id, studentId: id }),
    'safety:urgent_alert': async id => ({ studentId: id }), 'safety:filter_bypass': async id => ({ studentId: id }),
    'ai-chats:urgent': async id => ({ id, userId: id, audience: 'student' }),
  };
  for (const [event, payload] of Object.entries(say)) {
    limited.heard.length = all.heard.length = 0;
    for (const s of ['high', 'middle']) events.emit(event, await payload(P[s].id));
    await new Promise(r => setTimeout(r, 150));
    assert.deepEqual([limited.heard.length, all.heard.length], [1, 2], event);
  }
  events.emit('safety:filter_bypass', { studentId: null });
  limited.heard.length = 0;
  await new Promise(r => setTimeout(r, 50));
  assert.equal(limited.heard.length, 0, 'a device without a student is for the district');

  const [own, other] = [await classOf('high'), await classOf('middle')];
  for (const cls of [own, other]) await limited.send('join:class', cls.id);
  assert.ok(limited.rooms.has(`class:${own.id}`) && !limited.rooms.has(`class:${other.id}`));
  await limited.send('join:liveview', P.high.id);
  await limited.send('join:liveview', P.middle.id);
  assert.ok(limited.rooms.has(`liveview:${P.high.id}`) && !limited.rooms.has(`liveview:${P.middle.id}`));

  // Limiting someone who has pages open takes effect there as well.
  await all.send('join:liveview', P.middle.id);
  await setRoles('union', 'staff', [P.all], { [P.all]: { schools: [P.High.id] } });
  await new Promise(r => setTimeout(r, 200));
  assert.ok(!all.rooms.has(`liveview:${P.middle.id}`) && !all.rooms.has('unblock-requests') && all.rooms.has('unblock-requests:places'));
});

test('ClassGuard points out who gets a school\'s alerts and can\'t open them', options, async () => {
  for (const school of [P.High, P.Middle]) await insert('school_alert_people', { school_id: school.id, email: P.bySchool.email, safety: true, ai_chats: false, filter_bypass: false });
  const { schools } = await require('../src/services/safetyRecipients').overview();
  const of = school => schools.find(s => s.id === school.id).people[0].cannot_open;
  assert.deepEqual([of(P.High), of(P.Middle)], [[], ['safety']]);

  // And an account for one school on the email list for every school.
  const { withSchools } = require('../src/services/unblockNotices');
  assert.deepEqual((await withSchools({ emails: [P.bySchool.email, P.boss.email, 'nobody@example.org'] })).too_much, [P.bySchool.email]);
});

test('a role that reaches every class doesn\'t widen the classroom tools of a limited one', options, async () => {
  const [high, cls] = [{ cls: await classOf('high') }, await classOf('middle')];
  const wide = await newRole('Every class', ['classes.view', 'classes.edit', 'any_class.edit']);
  const tries = (student = P.middle, cls_ = cls) => Promise.all([
    call('mixed', 'POST', '/extension/lock-request', { student_id: student.id }),
    call('mixed', 'POST', '/extension/unlock-request', { student_id: student.id }),
    call('mixed', 'POST', '/extension/open-tab-request', { student_id: student.id, url: 'https://example.org' }),
    call('mixed', 'POST', '/extension/close-tab-request', { student_id: student.id }),
    call('mixed', 'POST', `/liveView/class-broadcast/${cls_.id}/start`),
    call('mixed', 'POST', `/classes/${cls_.id}/lessons`, { name: 'x' }),
    call('mixed', 'POST', `/classes/${cls_.id}/groups`, { name: 'x' }),
    call('mixed', 'PATCH', `/classes/${cls_.id}/live`, {}),
    call('mixed', 'POST', '/chat/threads', { student_ids: [student.id], type: 'direct' }),
    call('mixed', 'POST', '/chat/broadcast', { student_ids: [student.id], body: 'x' }),
    call('mixed', 'POST', '/lockdown', { student_ids: [student.id], target_url: 'https://example.org' }),
    call('mixed', 'GET', `/macControl/${cls_.id}/apps`),
    call('mixed', 'GET', `/classes/${cls_.id}/timelines`),
  ]).then(all => all.map(r => r.status));
  assert.equal((await setRoles('mixed', 'staff', [P.all, wide], { [P.all]: { schools: [P.High.id] } })).status, 200);
  const inHigh = async () => assert.ok(!(await tries(P.high, high.cls)).some(s => s === 403 || s >= 500), 'the tools work in their own school');
  assert.deepEqual([...new Set(await tries())], [403]);
  await inHigh();
  const test_ = await insert('lockdown_sessions', { student_id: P.middle.id, teacher_id: P.teacher.id, target_url: 'https://example.org' });
  assert.deepEqual((await call('mixed', 'GET', '/lockdown/active')).body.map(t => t.student_id), [P.high.id]);
  assert.equal((await call('mixed', 'GET', `/lockdown/${test_.id}/events`)).status, 403);
  assert.equal((await call('mixed', 'DELETE', `/lockdown/${test_.id}`)).status, 403);
  assert.equal((await call('mixed', 'POST', '/unblockRequests', { domain: `x-${tag}.example.org`, class_id: cls.id })).status, 404);
  const page = await call('mixed', 'GET', `/classes/${cls.id}`);
  assert.deepEqual([page.status, page.body.is_main, page.body.may_teach], [200, false, false], 'seeing every class comes from the other role');

  // Only the limited role: the same, and the other school's classes aren't shown either.
  await setRoles('mixed', 'staff', [P.all], { [P.all]: { schools: [P.High.id] } });
  assert.deepEqual([...new Set(await tries())], [403]);
  await inHigh();
  const own = await call('mixed', 'GET', `/classes/${high.cls.id}`);
  assert.deepEqual([own.status, own.body.is_main, own.body.may_teach], [200, true, true]);
  // Creating, renaming and emptying classes stays with the district.
  for (const [method, url, body] of [['POST', '/classes', { name: 'x' }], ['PATCH', `/classes/${high.cls.id}`, { name: 'x' }], ['DELETE', `/classes/${high.cls.id}`],
    ['POST', `/classes/${high.cls.id}/members`, { student_ids: [P.middle.id] }], ['POST', `/classes/${high.cls.id}/sync-roster`]]) {
    assert.equal((await call('mixed', method, url, body)).status, 403, `${method} ${url}`);
  }
  // Seeing classes without the right to act in them.
  const look = await newRole('Looks', ['classes.view', 'my_classes.view', 'my_classes.edit', 'class_control.edit']);
  await setRoles('mixed', 'staff', [look], { [look]: { schools: [P.High.id] } });
  const seen = await call('mixed', 'GET', `/classes/${high.cls.id}`);
  assert.deepEqual([seen.status, seen.body.is_main, seen.body.may_teach], [200, false, false]);
  assert.equal((await call('mixed', 'POST', '/extension/lock-request', { student_id: P.high.id })).status, 403);
  assert.equal((await call('mixed', 'POST', `/classes/${high.cls.id}/lessons`, { name: 'x' })).status, 403);

  // A Classroom role without a limit does act in every class, as before.
  const tools = await newRole('Tools', ['class_control.edit']);
  await setRoles('mixed', 'staff', [P.all, wide, tools], { [P.all]: { schools: [P.High.id] } });
  assert.equal((await call('mixed', 'POST', '/extension/lock-request', { student_id: P.middle.id })).status, 200);
  assert.equal((await call('mixed', 'POST', '/chat/broadcast', { student_ids: [P.middle.id], body: 'x' })).status, 403);
});
