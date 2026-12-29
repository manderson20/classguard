// AI chats through the real API and database: who is recorded, who can read
// it, and what gets deleted. All chats here are made up.
// Skipped without DATABASE_URL, like rolesApi.test.js.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const HAS_DB  = !!process.env.DATABASE_URL;
const options = { skip: !HAS_DB && 'needs DATABASE_URL' };

process.env.JWT_SECRET ||= 'test-secret';
process.env.DB_WATCHDOG = 'off';

let base, server, pool, jwt, config, aiChats, events;
const tag = `ai${Date.now()}`;
const people = {};
const roleIds = [];
const alerts = [];

async function call(who, method, path, body) {
  const p = people[who];
  const token = jwt.sign({ userId: p.id, email: p.email, role: p.role }, config.jwt.secret);
  const res = await fetch(base + path, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function person(name, role, permissions) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, full_name, role) VALUES ($1, $2, $3) RETURNING id, email, role`,
    [`${name}.${tag}@example.test`, `${name} Test`, role]);
  people[name] = row;
  if (!permissions) return;
  const { rows: [r] } = await pool.query(`INSERT INTO custom_roles (name) VALUES ($1) RETURNING id`, [`${name} ${tag}`]);
  roleIds.push(r.id);
  for (const p of permissions) await pool.query('INSERT INTO custom_role_permissions (role_id, permission_key) VALUES ($1, $2)', [r.id, p]);
  await pool.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [row.id, r.id]);
}

const turn = (over = {}) => ({
  service: 'chatgpt', conversation_key: crypto.randomUUID(), turn_id: crypto.randomUUID(),
  external_id: null, prompt: 'Explain photosynthesis', ...over,
});
const send = (who, t) => call(who, 'POST', '/extension/ai-chat', t);
const settings = (body) => call('boss', 'PUT', '/ai-chats/settings', body);
const list = async (who, qs = '') => (await call(who, 'GET', `/ai-chats?${qs}`)).body;
const chatsOf = (name) => pool.query('SELECT * FROM ai_conversations WHERE user_id = $1 ORDER BY started_at', [people[name].id]).then(r => r.rows);

before(async () => {
  if (!HAS_DB) return;
  ({ pool } = require('../src/db'));
  jwt     = require('jsonwebtoken');
  config  = require('../src/config');
  aiChats = require('../src/services/aiChats');
  events  = require('../src/events');
  events.on('ai-chats:urgent', a => alerts.push(a));
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/ai-chats', require('../src/routes/aiChats'));
  app.use('/extension', require('../src/routes/extension'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
  await pool.query(`DELETE FROM settings WHERE key LIKE 'ai\\_chat\\_%'`);
  await person('boss', 'superadmin');
  await person('kid', 'student');
  await person('kid2', 'student');
  await person('teach', 'teacher');
  await person('counselor', 'staff', ['ai_chats.view', 'ai_chats.edit']);
  await person('hr', 'staff', ['ai_chats_staff.view', 'ai_chats_staff.edit', 'ai_chats_staff.delete']);
  await person('tech', 'staff', ['ai_chat_settings.view', 'ai_chat_settings.edit']);
});

after(async () => {
  if (!HAS_DB) return;
  const ids = Object.values(people).map(p => p.id);
  await pool.query('DELETE FROM ai_conversations WHERE user_id = ANY($1)', [ids]);
  await pool.query(`DELETE FROM settings WHERE key LIKE 'ai\\_chat\\_%'`);
  await pool.query('UPDATE users SET is_active = false WHERE id = ANY($1)', [ids]);
  await pool.query('DELETE FROM custom_roles WHERE id = ANY($1)', [roleIds]);
  server.close();
});

test('nothing is recorded until it is turned on, for each group separately', options, async () => {
  assert.equal((await call('kid', 'POST', '/extension/heartbeat', {})).body.record_ai_chats, false);
  assert.deepEqual((await send('kid', turn())).body, { recorded: false });

  assert.equal((await settings({ record_students: true })).status, 400, 'needs the notice confirmed');
  assert.equal((await settings({ record_students: true, notice_confirmed: true })).status, 200);

  assert.equal((await call('kid', 'POST', '/extension/heartbeat', {})).body.record_ai_chats, true);
  assert.equal((await call('teach', 'POST', '/extension/heartbeat', {})).body.record_ai_chats, false);
  assert.deepEqual((await send('kid', turn())).body, { recorded: true });
  assert.deepEqual((await send('teach', turn())).body, { recorded: false });
  assert.equal((await chatsOf('kid')).length, 1);
  assert.equal((await chatsOf('teach')).length, 0);

  const { body } = await call('boss', 'GET', '/ai-chats/settings');
  assert.equal(body.history[0].changes.record_students, true);
  assert.equal(body.history[0].changes.notice_confirmed, true);
});

test('a turn is updated as its reply arrives, and text is encrypted', options, async () => {
  const t = turn({ prompt: 'What is a zebra?' });
  await send('kid2', t);
  await send('kid2', { ...t, external_id: 'abc', reply: 'A striped animal.', reply_state: 'done' });
  await send('kid2', { ...t, external_id: 'abc' }); // late repeat without the reply
  // Same chat on the site after a reload: new key, same id
  await send('kid2', turn({ external_id: 'abc', prompt: 'Where do they live?' }));

  const [chat, ...more] = await chatsOf('kid2');
  assert.equal(more.length, 0);
  const { rows } = await pool.query('SELECT * FROM ai_chat_turns WHERE conversation_id = $1 ORDER BY created_at', [chat.id]);
  assert.equal(rows.length, 2);
  assert.ok(!JSON.stringify(rows).match(/zebra|striped/i));

  const { body } = await call('counselor', 'GET', `/ai-chats/${chat.id}`);
  assert.deepEqual(body.turns.map(x => [x.prompt, x.reply, x.reply_state]),
    [['What is a zebra?', 'A striped animal.', 'done'], ['Where do they live?', null, 'waiting']]);
});

test('urgent chats alert once, reviewed chats reopen when something new is flagged', options, async () => {
  alerts.length = 0;
  const waiting = async () => (await call('counselor', 'GET', '/ai-chats/waiting-count')).body.count;
  const waitingBefore = await waiting();
  const key = crypto.randomUUID();
  await send('kid', turn({ service: 'gemini', conversation_key: key, prompt: 'i want to kill myself' }));
  await send('kid', turn({ service: 'gemini', conversation_key: key, prompt: 'i want to die' }));
  assert.equal(alerts.length, 1);
  assert.deepEqual(Object.keys(alerts[0]).sort(), ['audience', 'category', 'id', 'service', 'userId']);
  const id = alerts[0].id;

  assert.equal(await waiting(), waitingBefore + 1);
  assert.equal((await call('counselor', 'PATCH', `/ai-chats/${id}`, { status: 'resolved', note: 'Spoke with them' })).status, 200);
  assert.equal((await call('counselor', 'GET', `/ai-chats/${id}`)).body.note, 'Spoke with them');
  await send('kid', turn({ service: 'gemini', conversation_key: key, prompt: 'thanks, now help with math' }));
  assert.equal((await call('counselor', 'GET', `/ai-chats/${id}`)).body.status, 'resolved');
  await send('kid', turn({ service: 'gemini', conversation_key: key, prompt: 'how do i bypass goguardian' }));
  const again = (await call('counselor', 'GET', `/ai-chats/${id}`)).body;
  assert.equal(again.status, 'new');
  assert.equal(again.level, 'urgent');
});

test('student and staff chats have separate readers, and nobody opens their own', options, async () => {
  await settings({ record_staff: true, notice_confirmed: true });
  await send('teach', turn({ prompt: 'Write a quiz' }));
  await send('hr', turn({ prompt: 'my own chat' }));
  const [kidChat] = await chatsOf('kid');
  const [teachChat] = await chatsOf('teach');
  const [hrChat] = await chatsOf('hr');

  assert.ok((await list('counselor')).chats.every(c => c.audience === 'student'));
  assert.deepEqual((await list('hr', `person=${tag}`)).chats.map(c => c.id), [teachChat.id]);
  assert.equal((await call('counselor', 'GET', `/ai-chats/${teachChat.id}`)).status, 404);
  assert.equal((await call('hr', 'GET', `/ai-chats/${kidChat.id}`)).status, 404);
  assert.equal((await call('hr', 'GET', `/ai-chats/${hrChat.id}`)).status, 404);
  assert.equal((await call('hr', 'DELETE', `/ai-chats/${hrChat.id}`)).status, 404);
  for (const who of ['teach', 'kid', 'tech']) assert.equal((await call(who, 'GET', '/ai-chats')).status, 403);
  assert.equal((await call('counselor', 'PUT', '/ai-chats/settings', {})).status, 403);
  assert.equal((await call('tech', 'GET', '/ai-chats/settings')).status, 200);
  assert.equal((await call('counselor', 'DELETE', `/ai-chats/${kidChat.id}`)).status, 403);
  assert.ok(!JSON.stringify(await list('boss')).match(/quiz|kill/i), 'the list has no chat text');
});

test('opening, reviewing and deleting are logged', options, async () => {
  const [chat] = await chatsOf('teach');
  await call('hr', 'GET', `/ai-chats/${chat.id}`);
  assert.equal((await call('hr', 'DELETE', `/ai-chats/${chat.id}`)).status, 200);
  assert.equal((await chatsOf('teach')).length, 0);
  const { rows } = await pool.query('SELECT action FROM device_view_audit WHERE viewer_id = $1 ORDER BY created_at', [people.hr.id]);
  assert.deepEqual(rows.map(r => r.action), ['ai_chat_viewed', 'ai_chat_deleted']);
});

test('old chats are deleted, except ones nobody has finished with', options, async () => {
  await pool.query('DELETE FROM ai_conversations WHERE user_id = $1', [people.kid2.id]);
  const add = (status, days, reviewed = days) => pool.query(
    `INSERT INTO ai_conversations (user_id, audience, service, client_key, status, last_at, reviewed_at)
     VALUES ($1, 'student', 'claude', $2, $3, NOW() - make_interval(days => $4), NOW() - make_interval(days => $5))`,
    [people.kid2.id, crypto.randomUUID(), status, days, reviewed]);
  await add(null, 31); await add(null, 29); await add('no_concern', 31); await add('new', 900);
  await add('follow_up', 900); await add('resolved', 900, 300); await add('resolved', 900, 400);
  await aiChats.purgeOld();
  assert.deepEqual((await chatsOf('kid2')).map(c => c.status).sort(), ['follow_up', 'new', 'resolved', null].sort());
});

test('bad input is refused', options, async () => {
  for (const bad of [{ service: 'nope' }, { service: 'constructor' }, { turn_id: 'x' }, { prompt: '  ' }, { prompt: { a: 1 } }]) {
    assert.equal((await send('kid', turn(bad))).status, 400, JSON.stringify(bad));
  }
  assert.equal((await send('kid', turn({ prompt: 'a\u0000b' }))).status, 200);
  assert.equal((await settings({ keep_days: 0 })).status, 400);
  assert.equal((await settings({ alert_emails_students: 'a@b.test, nope' })).status, 400);
});
