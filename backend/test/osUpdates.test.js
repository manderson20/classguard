// What the update watcher reports about Ubuntu's security updates, with stand-ins
// for the programs the script asks.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { clean } = require('../src/services/osUpdates');

const SCRIPT = path.join(__dirname, '../../infrastructure/os-updates/report.sh');
const ON = `APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Allowed-Origins:: "\${distro_id}:\${distro_codename}-security";`;

test('the script says what Ubuntu is set to', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osup-'));
  const got = [];
  const server = http.createServer(async (req, res) => {
    let text = ''; for await (const part of req) text += part;
    got.push([req.url, JSON.parse(text)]); res.end('{}');
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const write = (name, text, mode) => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, { mode }); return f; };
  const program = (name, text) => write(`bin/${name}`, `#!/bin/bash\n${text}\n`, 0o755);
  const run = async (config, { installed = 'install ok installed', timers = 0, fresh = true } = {}) => {
    write('config', config);
    program('apt-config', `cat ${dir}/config`);
    program('dpkg-query', `echo '${installed}'`);
    program('systemctl', `exit ${timers}`);
    program('apt-get', `echo 'Inst openssl [1] (2 Ubuntu:24.04/noble-security [amd64])'; echo 'Inst vim [1] (2 Ubuntu:24.04/noble-updates [amd64])'`);
    if (fresh) fs.rmSync(`${dir}/state`, { recursive: true, force: true });
    await promisify(execFile)('bash', [SCRIPT], { env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, OS_ROOT: dir,
      CLASSGUARD_STATE_DIR: `${dir}/state`, CLASSGUARD_API: `http://127.0.0.1:${server.address().port}`, no_proxy: '127.0.0.1' } });
    return got.at(-1)?.[1];
  };
  try {
    write('etc/os-release', 'PRETTY_NAME="Ubuntu 24.04.1 LTS"\n');
    const stamp = write('var/lib/apt/periodic/unattended-upgrades-stamp', '');
    fs.utimesSync(stamp, 1_790_000_000, 1_790_000_000);
    assert.deepEqual(await run(ON), { system: 'Ubuntu 24.04.1 LTS', on: true, restarts: false, last_run: 1_790_000_000, waiting: 1, restart_since: 0 });
    assert.equal(got[0][0], '/api/v1/ha/os-updates');
    await run(ON, { fresh: false });
    assert.equal(got.length, 1, 'once an hour');

    fs.utimesSync(write('var/run/reboot-required', ''), 1_790_000_500, 1_790_000_500);
    const now = await run(`${ON}\nUnattended-Upgrade::Automatic-Reboot "true";`);
    assert.equal(now.restart_since, 1_790_000_500);
    assert.equal(now.restarts, true);

    assert.equal((await run(ON.replace('Upgrade "1"', 'Upgrade "0"'))).on, false);
    assert.equal((await run(ON.replace('-security', ''))).on, false, 'on, but not for security updates');
    assert.equal((await run(`${ON}\nAPT::Periodic::Enable "0";`)).on, false);
    assert.equal((await run(ON, { installed: 'deinstall ok config-files' })).on, false);
    assert.equal((await run(ON, { timers: 3 })).on, false, 'its timer is stopped');
  } finally {
    server.close(); server.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('only known values are kept', () => {
  const kept = clean({ system: '<b>Ubuntu</b> 24.04', on: 'yes', waiting: -1, last_run: 0, restart_since: 'x', extra: 1 });
  assert.equal(kept.system, 'bUbuntub 24.04');
  assert.deepEqual([kept.on, kept.waiting, kept.last_run, kept.restart_since, kept.restarts, kept.extra], [null, null, null, null, false, undefined]);
});
