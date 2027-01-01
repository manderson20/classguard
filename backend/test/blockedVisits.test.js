// Pages that Chrome itself blocks, reported by the block page. Needs the
// migrated test database and Redis.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');

test('a page Chrome blocked is recorded with its reason and sent to the live class', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const events = require('../src/events');
  const { insertBrowserHistoryBatch } = require('../src/services/scheduler');
  const { runReport } = require('../src/services/reports');
  const express = require('express');
  const app = express();
  app.use(express.json(), require('../src/routes/extension'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));

  const tag = `b${Date.now().toString(36)}`;
  const { rows: [{ id: user }] } = await query(`INSERT INTO users (email, role) VALUES ($1, 'student') RETURNING id`, [`${tag}@example.org`]);
  const { rows: [{ id: policy }] } = await query('INSERT INTO policies (name) VALUES ($1) RETURNING id', [tag]);
  await query(`INSERT INTO policy_assignments (policy_id, target_type, target_id) VALUES ($1, 'student', $2)`, [policy, user]);
  await query(`INSERT INTO policy_domain_rules (policy_id, domain, rule_type) VALUES ($1, $2, 'deny')`, [policy, `${tag}.example`]);
  const live = [];
  const onActivity = a => { if (a.studentId === user) live.push(a); };
  events.on('student:activity', onActivity);
  const token = require('jsonwebtoken').sign({ userId: user, role: 'student' }, require('../src/config').jwt.secret);
  const send = async (body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/tab-event`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(res.status, 200);
    return res.json();
  };
  try {
    const from = new Date(Date.now() - 1000);
    const reply = await send({ url: `https://www.${tag}.example/page`, blocked: true, block_reason: 'policy' });
    assert.ok(!reply.requestScreenshot && !reply.checkSite && !reply.blockSite, 'nothing opened, so nothing to look at');
    await send({ url: 'https://unlisted.example/', blocked: true, block_reason: 'lesson' });
    await send({ url: 'https://changed.example/', blocked: true, block_reason: 'made up' });
    assert.deepEqual(live.map(a => [a.action, a.block_reason]), [['blocked', 'deny_list'], ['blocked', 'lesson_mode'], ['blocked', 'policy']]);

    const stream = await redis.xrevrange('classguard:tab-events', '+', '-', 'COUNT', 10);
    const records = stream.map(([, f]) => Object.fromEntries(f.flatMap((v, i) => (i % 2 ? [] : [[v, f[i + 1]]])))).filter(r => r.student_id === user);
    await insertBrowserHistoryBatch(records);
    const { rows } = await query('SELECT url, action FROM browser_history WHERE user_id = $1', [user]);
    assert.equal(rows.length, 3);
    assert.ok(rows.every(r => r.action === 'blocked'));
    const { summary } = await runReport('dns_filtering', { from, to: new Date(Date.now() + 1000) });
    assert.ok(summary.pages_blocked_in_chrome >= 3);
  } finally {
    events.off('student:activity', onActivity);
    await query('DELETE FROM browser_history WHERE user_id = $1', [user]);
    await query('DELETE FROM users WHERE id = $1', [user]);
    await query('DELETE FROM policies WHERE id = $1', [policy]);
    server.close();
  }
});
