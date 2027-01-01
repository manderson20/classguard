const { test } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

test('says so when the backend has refused the filter for a minute', async () => {
  let status = 429;
  const server = http.createServer((req, res) => { res.writeHead(status); res.end('{}'); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  require('../src/config').backend.url = url;
  const health = require('../src/backendHealth');
  const axios = require('axios');
  const ask = () => axios.get(`${url}/api/v1/policies/network-policy`).catch(() => {});
  const in61s = () => Date.now() + 61_000;

  await ask();
  assert.equal(health.state().ok, true, 'not for a short outage');
  assert.equal(health.state(in61s()).ok, false);
  assert.ok(health.state(in61s()).since);
  await axios.get('http://127.0.0.1:1/elsewhere').catch(() => {});
  status = 404;
  await ask();
  assert.equal(health.state(in61s()).ok, true, 'an unknown student is an answer');
  server.close();
  server.closeAllConnections();
  await ask();
  assert.equal(health.state(in61s()).ok, false, 'no answer at all');
});
