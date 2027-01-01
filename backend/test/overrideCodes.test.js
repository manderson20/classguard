// A code from staff opens a blocked site for the student who types it. Uses the
// migrated test database and Redis that CI provides.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

test('a code opens the site in Chrome and DNS, and can be closed early', { skip: !HAS_DB }, async () => {
  const { query } = require('../src/db');
  const redis = require('../src/redis');
  const { resolvePolicy } = require('../src/services/policyResolver');
  const siteAccess = require('../src/services/siteAccess');
  const tag = `code${Date.now().toString(36)}`;
  const site = `${tag}.example`;
  const app = express();
  app.use(express.json());
  app.use('/', require('../src/routes/overrideCodes'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  const user = async (name, role) => {
    const { rows: [u] } = await query(
      'INSERT INTO users (google_id, email, full_name, role) VALUES ($1, $2, $3, $4) RETURNING id', [`${tag}-${name}`, `${name}-${tag}@s.example`, name, role]);
    return { id: u.id, token: jwt.sign({ userId: u.id, role }, process.env.JWT_SECRET, { expiresIn: '5m' }) };
  };
  const call = async (who, path, body, ip) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(who && { Authorization: `Bearer ${who.token}` }), ...(ip && { 'X-Real-IP': ip }) },
    });
    return { status: res.status, body: await res.json() };
  };
  const net = `10.${Date.now() % 250}.${process.pid % 250}`;
  const ips = [1, 2, 3, 4].map(n => `${net}.${n}`);
  const inDns = ip => redis.get(`classguard:override:${ip}:${site}`);
  const inChrome = async who => (await resolvePolicy(who.id)).resolvedAllowDomains.includes(site);
  const [student, other, admin] = await Promise.all([user('student', 'student'), user('other', 'student'), user('admin', 'superadmin')]);
  const make = async (extra = {}) => (await call(admin, '/', { domain: `www.${site}`, ...extra })).body.code;
  try {
    assert.equal((await call(admin, '/', { domain: 'not a site' })).status, 400);

    // Typed on a page under the site, by someone signed in to Chrome
    const code = await make();
    assert.equal(await inChrome(student), false);
    assert.equal((await call(student, '/verify', { code, domain: `other${site}` }, ips[0])).status, 404, 'another site that ends the same');
    const ok = await call(student, '/verify', { code: code.toLowerCase(), domain: `shop.${site}` }, ips[0]);
    assert.deepEqual([ok.status, ok.body.valid, ok.body.domain], [200, true, site]);
    assert.deepEqual([await inChrome(student), await inChrome(other), await inDns(ips[0])], [true, false, student.id]);
    assert.equal((await call(other, '/verify', { code, domain: site }, ips[1])).status, 404, 'works once');

    // On the page DNS shows nobody signs in. The address says who it is, for 3 minutes.
    const seen = at => redis.set(`device:${ips[1]}`, JSON.stringify({ studentId: other.id, at }), 'EX', 60);
    await seen(Date.now() - 10 * 60_000);
    assert.equal((await call(null, '/verify', { code: await make(), domain: site }, ips[1])).status, 200);
    assert.deepEqual([await inChrome(other), await inDns(ips[1])], [false, '1']);
    await seen(Date.now());
    assert.equal((await call(null, '/verify', { code: await make(), domain: site }, ips[1])).status, 200);
    assert.equal(await inChrome(other), true);

    // A code for one student
    const personal = await make({ target_student_id: student.id });
    assert.equal((await call(other, '/verify', { code: personal, domain: site }, ips[2])).status, 403);
    assert.equal((await call(null, '/verify', { code: personal, domain: site }, ips[2])).status, 403);
    assert.equal((await call(student, '/verify', { code: personal, domain: site }, ips[2])).status, 200);

    // Staff aren't filtered in Chrome, only by DNS
    assert.equal((await call(admin, '/verify', { code: await make(), domain: site }, ips[3])).status, 200);
    assert.equal(await inDns(ips[3]), admin.id);

    // Closing it early closes both
    const open = (await siteAccess.list()).filter(s => s.host === site);
    assert.equal(open.length, 2);
    for (const row of open) await siteAccess.close(row.id);
    assert.deepEqual([await inChrome(student), await inDns(ips[0]), await inDns(ips[1])], [false, null, null]);
  } finally {
    server.close();
    await redis.del(...ips.flatMap(ip => [`device:${ip}`, `classguard:override:${ip}:${site}`]));
    await query('DELETE FROM override_codes WHERE domain = $1', [site]);
    await query('DELETE FROM users WHERE google_id LIKE $1', [`${tag}-%`]);
  }
});
