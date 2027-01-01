// What people type must not become extra settings in files a root process reads.
// No database needed.
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs   = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const keepalived = require('../src/services/keepalived');
const chrony     = require('../src/services/chrony');
const { isServerList } = require('../src/services/hostConfig');

const nas = (over) => ({ name: 'AP', shortname: 'ap', ip_address: '10.0.0.1', shared_secret: 'testing123', vendor: 'unifi', description: null, ...over });
// Lines that do something: not a comment, not empty.
const live = (conf) => conf.split('\n').map(l => l.replace(/#.*/, '').trim()).filter(Boolean);

test('an ordinary NAS client is written as before', () => {
  assert.deepEqual(live(keepalived.generateFreeRadiusClients([nas({ shared_secret: 'Ab-9_x.Y' })])),
    ['client ap {', 'ipaddr  = 10.0.0.1', 'secret  = Ab-9_x.Y', 'vendor  = unifi', '}']);
});

test('no field of a NAS client can add a line', () => {
  const evil = 'x\n}\n$INCLUDE /tmp/evil\nclient y {\r\u2028';
  const normal = live(keepalived.generateFreeRadiusClients([nas()])).length;
  for (const field of ['name', 'shortname', 'vendor', 'description']) {
    assert.equal(live(keepalived.generateFreeRadiusClients([nas({ [field]: evil })])).length, normal, field);
  }
  assert.deepEqual(live(keepalived.generateFreeRadiusClients([nas({ shared_secret: evil })])), [], 'left out');
});

test('odd names and secrets saved earlier give a file FreeRADIUS can read', () => {
  const conf = keepalived.generateFreeRadiusClients([
    nas({ shortname: 'Core Switch {1}' }), nas({ shortname: '"', ip_address: '10.0.0.2' }), nas({ shortname: null, name: 'Küche', ip_address: '10.0.0.3' }),
    nas({ shared_secret: `it's \\ "\${prefix}" #1`, ip_address: '10.0.0.4' }),
  ]);
  assert.match(conf, /client Core-Switch-1 \{/);
  assert.match(conf, /client client \{/);
  assert.match(conf, /client K-che \{/);
  assert.ok(conf.includes(`secret  = 'it\\'s \\\\ "\${prefix}" #1'`));
});

test('Keepalived and chrony settings stay on their own line', () => {
  const evil = '10.0.0.9\n}\nvrrp_script x { script "/tmp/evil" }';
  const k = (cfg) => live(keepalived.generateKeepalived(cfg, { node_id: 'n1', failover_priority: 100 }));
  for (const key of ['vip_address', 'vip_interface', 'vrrp_instance_name', 'vrrp_auth_password']) {
    assert.equal(k({ [key]: evil }).length, k({}).length, key);
    assert.ok(!k({ [key]: evil }).some(l => l.includes('evil')), key);
  }
  const c = (cfg) => live(chrony.generateChronyConf(cfg));
  assert.equal(c({ upstream_pool: ['a\nmailonchange x 1'], allowed_subnets: ['10.0.0.0/8\nallow all'] }).filter(l => /^(mail|allow all)/.test(l)).length, 0);
});

test('only names and addresses are a Zabbix server', () => {
  for (const ok of ['zabbix.school.org', '10.0.0.5', 'fd00::5', '10.0.0.5, 10.0.0.6']) assert.ok(isServerList(ok), ok);
  for (const bad of ['', null, 'x;touch /tmp/a|e;#', 'a b', 'a\nb', '$(id)']) assert.ok(!isServerList(bad), String(bad));
});

test('the script on the server refuses such an address too', () => {
  const script = fs.readFileSync(path.join(__dirname, '../../infrastructure/zabbix/sync-zabbix-agent.sh'), 'utf8');
  const check = script.match(/if \[\[ ! "\$ZBX_SERVER" =~[\s\S]*?\nfi\n/)[0].replace(/logger/g, ': ');
  const passes = (server) => execFileSync('bash', ['-c', `${check}\necho passed`], { env: { ...process.env, ZBX_SERVER: server, ZBX_HOSTNAME: 'node-1' } }).toString().trim() === 'passed';
  assert.ok(passes('zabbix.school.org'));
  assert.ok(passes('10.0.0.5, 10.0.0.6'));
  assert.ok(!passes('x;touch /tmp/a|e;#'));
  assert.ok(!passes('a\nb'));
});
