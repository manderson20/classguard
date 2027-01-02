// The extension can be installed for staff. Nothing it sends about their pages may
// be saved or passed on. Needs the migrated test database and Redis.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');

test('pages, pictures and screen time are kept of students, never of staff', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const events = require('../src/events');
  const express = require('express');
  const app = express();
  app.use(express.json({ limit: '5mb' }), require('../src/routes/extension'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));

  const tag = `s${Date.now().toString(36)}`;
  const people = {};
  for (const role of ['student', 'staff', 'teacher', 'admin', 'superadmin']) {
    const { rows: [{ id }] } = await query('INSERT INTO users (email, role) VALUES ($1, $2) RETURNING id', [`${tag}.${role}@example.org`, role]);
    people[role] = id;
  }
  const ids = Object.values(people);
  const heard = [];
  const names = ['student:activity', 'student:screenshot', 'student:liveview_frame', 'safety:urgent_alert'];
  const listeners = names.map(name => [name, e => { if (ids.includes(e.studentId)) heard.push([name, e.studentId]); }]);
  listeners.forEach(([name, f]) => events.on(name, f));
  const call = async (role, method, route, body) => {
    const token = require('jsonwebtoken').sign({ userId: people[role], role }, require('../src/config').jwt.secret);
    const res = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
    });
    assert.equal(res.status, 200, `${role} ${route}`);
    return res.json();
  };
  const url = `https://${tag}.example/page`;
  const picture = `data:image/png;base64,${Buffer.from('89504e470d0a1a0a', 'hex').toString('base64')}`;
  const saved = async (role) => {
    const stream = await redis.xrevrange('classguard:tab-events', '+', '-', 'COUNT', 200);
    const { rows: [n] } = await query(
      `SELECT (SELECT COUNT(*)::int FROM screenshots WHERE student_id = $1) AS pictures,
              (SELECT COUNT(*)::int FROM screen_time_intervals WHERE student_id = $1) AS screen_time`, [people[role]]);
    return { pages: stream.filter(([, f]) => f.includes(people[role])).length, ...n };
  };
  try {
    for (const role of Object.keys(people)) {
      const visit = await call(role, 'POST', '/tab-event', { url, title: 'A page' });
      await call(role, 'POST', '/tab-event', { url: 'http://203.0.113.9/', is_direct_ip: true });
      await call(role, 'POST', '/heartbeat', { idle_state: 'active' });
      await call(role, 'POST', '/liveview-frame', { data_url: picture, url, title: 'A page' });
      const words = await call(role, 'GET', '/keywords');
      if (role === 'student') continue;
      assert.equal(visit.requestScreenshot, false, role);
      assert.deepEqual(words, [], `${role}: no words to look for`);
      // An extension that still has the old list of words.
      const shot = await call(role, 'POST', '/screenshot', { data_url: picture, url, trigger: 'content_violation', trigger_detail: 'keyword:x (self_harm)' });
      assert.equal(shot.kept, false, role);
      assert.deepEqual(await saved(role), { pages: 0, pictures: 0, screen_time: 0 }, role);
    }
    assert.ok(heard.every(([, id]) => id === people.student), 'nothing about staff reaches a live page or an alert');
    // So that this test would notice if it stopped sending anything at all.
    const student = await saved('student');
    assert.equal(student.pages, 2);
    assert.equal(student.screen_time, 1);
    assert.ok(heard.some(([name]) => name === 'student:liveview_frame'));
  } finally {
    listeners.forEach(([name, f]) => events.off(name, f));
    await query('DELETE FROM devices WHERE current_user_id = ANY($1)', [ids]);
    await query('DELETE FROM users WHERE id = ANY($1)', [ids]);
    server.close();
  }
});
