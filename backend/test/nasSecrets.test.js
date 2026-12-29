// Changing the secret of many NAS clients: ClassGuard and the UniFi controller
// must end up with the same one, whatever fails. No database needed.
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test, mock, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../src/db');
const unifi  = require('../src/services/network/unifi');
const { changeSecrets, getPlan } = require('../src/services/nasSecrets');

const OLD = 'old-secret-0123456789';
const NEW = 'new-secret-0123456789';
const server = (ip, port, x_secret = OLD) => ({ ip, port, x_secret });

let saved, staged, controllers, profiles, updateProfile, commitFails;

beforeEach(() => {
  saved = { unifi: OLD, cisco: OLD, default: OLD };
  controllers = [{ id: 'c1', name: 'Main' }];
  commitFails = false;
  profiles = [
    { _id: 'p1', name: 'ClassGuard', auth_servers: [server('10.0.0.5', 1812)], acct_servers: [server('10.0.0.5', 1813)] },
    { _id: 'p2', name: 'By hand', auth_servers: [server('10.0.0.6', 1812), server('192.0.2.9', 1812, 'someone-else')] },
    { _id: 'p3', name: 'Unrelated', auth_servers: [server('192.0.2.9', 1812, 'someone-else')] },
  ];
  updateProfile = (id, patch) => Object.assign(profiles.find(p => p._id === id), patch);
});

mock.method(pool, 'query', async (sql) => {
  if (sql.includes('radius_ha_config')) return { rows: [{ ip: '10.0.0.5' }] };
  if (sql.includes('FROM nodes')) return { rows: [{ api_url: 'http://10.0.0.6:3001' }, { api_url: 'https://name.example' }, { api_url: null }] };
  if (sql.includes('network_controllers')) return { rows: controllers };
  if (sql.includes('FROM radius_nas')) return { rows: [{ vendor: 'unifi', count: 2 }, { vendor: 'cisco', count: 1 }] };
  throw new Error(`unexpected query: ${sql}`);
});
mock.method(pool, 'connect', async () => ({
  release() {},
  async query(sql, params) {
    if (sql === 'BEGIN') staged = { ...saved };
    else if (sql === 'COMMIT') { if (commitFails) throw new Error('database went away'); saved = staged; }
    else if (sql === 'ROLLBACK') staged = null;
    else if (sql.includes('UPDATE radius_nas')) {
      const rows = [{ name: 'AP 1', vendor: 'unifi' }, { name: 'AP 2', vendor: 'unifi' }, { name: 'Core', vendor: 'cisco' }].filter(r => params[1].includes(r.vendor));
      for (const r of rows) staged[r.vendor] = params[0];
      return { rows };
    } else if (sql.includes('radius_default_nas_secret')) staged.default = params[0];
    else throw new Error(`unexpected query: ${sql}`);
    return { rows: [] };
  },
}));
mock.method(unifi, 'fetchRadiusProfiles', async () => {
  if (profiles instanceof Error) throw profiles;
  return structuredClone(profiles);
});
mock.method(unifi, 'fetchDevices', async () => [{ ip: '10.1.0.1' }]);
mock.method(unifi, 'updateRadiusProfile', async (controller, id, patch) => updateProfile(id, patch));

const secretsOf = (id) => {
  const p = profiles.find(x => x._id === id);
  return [...p.auth_servers, ...(p.acct_servers || [])].map(s => s.x_secret);
};
const unchanged = () => {
  assert.deepEqual(saved, { unifi: OLD, cisco: OLD, default: OLD });
  assert.deepEqual(secretsOf('p1'), [OLD, OLD]);
  assert.deepEqual(secretsOf('p2'), [OLD, 'someone-else']);
};

test('both sides get the new secret, and other RADIUS servers keep theirs', async () => {
  const result = await changeSecrets({ vendors: ['unifi', 'cisco'], secret: NEW, updateUnifi: true });
  assert.deepEqual(saved, { unifi: NEW, cisco: NEW, default: NEW });
  assert.deepEqual(secretsOf('p1'), [NEW, NEW]);
  assert.deepEqual(secretsOf('p2'), [NEW, 'someone-else']);
  assert.deepEqual(secretsOf('p3'), ['someone-else']);
  assert.equal(result.updated, 3);
  assert.equal(result.manual.length, 1, 'the Cisco one has to be done by hand');
  assert.deepEqual(result.profiles.map(p => p.profile), ['ClassGuard', 'By hand']);
});

test('another server in the ClassGuard profile keeps its secret', async () => {
  profiles[0].auth_servers.push(server('192.0.2.9', 1812, 'someone-else'));
  await changeSecrets({ vendors: ['unifi'], secret: NEW, updateUnifi: true });
  assert.deepEqual(secretsOf('p1'), [NEW, 'someone-else', NEW]);
});

test('another vendor alone leaves UniFi and the default secret as they were', async () => {
  await changeSecrets({ vendors: ['cisco'], secret: NEW, updateUnifi: true });
  assert.deepEqual(saved, { unifi: OLD, cisco: NEW, default: OLD });
  assert.deepEqual(secretsOf('p1'), [OLD, OLD]);
});

test('leaving the controller alone counts UniFi as still to do', async () => {
  const result = await changeSecrets({ vendors: ['unifi'], secret: NEW, updateUnifi: false });
  assert.equal(result.manual.length, 2);
  assert.deepEqual(secretsOf('p1'), [OLD, OLD]);
});

test('an unreachable controller, or one not using ClassGuard, changes nothing', async () => {
  const real = profiles;
  const run = () => changeSecrets({ vendors: ['unifi'], secret: NEW, updateUnifi: true });
  profiles = new Error('timeout');
  await assert.rejects(run, /Nothing was changed.*timeout/);
  profiles = [real[2]];
  await assert.rejects(run, /No RADIUS profile/);
  profiles = structuredClone(real);
  delete profiles[1].auth_servers[1].x_secret;
  await assert.rejects(run, /can't read the secrets/);
  profiles = real;
  unchanged();
});

test('a failure part-way puts the finished profiles back', async () => {
  const apply = updateProfile;
  // Applied, but the answer never arrived: the worst case.
  updateProfile = (id, patch) => { apply(id, patch); if (id === 'p2' && patch.auth_servers[0].x_secret === NEW) throw new Error('timeout'); };
  await assert.rejects(changeSecrets({ vendors: ['unifi'], secret: NEW, updateUnifi: true }), /Nothing was changed/);
  unchanged();
});

test('a plain refusal is reported as nothing changed', async () => {
  updateProfile = () => { throw Object.assign(new Error('no permission'), { response: { status: 403 } }); };
  await assert.rejects(changeSecrets({ vendors: ['unifi'], secret: NEW, updateUnifi: true }), { status: 502, message: 'Nothing was changed. UniFi controller Main: no permission' });
  unchanged();
});

test('a database failure at the end puts the controller back', async () => {
  commitFails = true;
  await assert.rejects(changeSecrets({ vendors: ['unifi'], secret: NEW, updateUnifi: true }));
  unchanged();
});

test('says which profiles could not be put back', async () => {
  updateProfile = () => { throw new Error('timeout'); };
  await assert.rejects(changeSecrets({ vendors: ['unifi'], secret: NEW, updateUnifi: true }), /may have the new one: "ClassGuard" on Main/);
});

test('refuses secrets that would break clients.conf, and an empty choice', async () => {
  for (const secret of ['short', 'a'.repeat(49), 'has spaces in the secret', 'injected-secret\n}\nclient x', '#comment-secret-123', undefined]) {
    await assert.rejects(changeSecrets({ vendors: ['unifi'], secret }), { status: 400 });
  }
  await assert.rejects(changeSecrets({ vendors: [], secret: NEW }), { status: 400 });
  await assert.rejects(changeSecrets({ vendors: ['meraki'], secret: NEW }), { status: 400 });
  unchanged();
});

test('the preview names profiles and never shows a secret', async () => {
  const plan = await getPlan();
  assert.deepEqual(plan.controllers, [{ name: 'Main', profiles: ['ClassGuard', 'By hand'], other_profiles: ['Unrelated'] }]);
  assert.ok(!JSON.stringify(plan).includes(OLD));
});
