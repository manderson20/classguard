const test   = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs     = require('node:fs');
const { spawnSync } = require('node:child_process');
const macApp = require('../src/services/macApp');

const config = {
  server_url: 'https://classguard.example.org', enrollment_key: 'abc123',
  gate_enabled: true, organization_name: 'Smith & Sons <High>', unlock_code_hash: 'ff00',
};

test('the unlock code hash matches the Mac app', () => {
  // mac-app/Tests checks the same value.
  assert.equal(macApp.hashUnlockCode('example-code-123'), 'a38a15f3f1dc95c671744b8643bbb0bdfea2f6455486b964b7890ac5abbd0c47');
});

test('server address: https only, trimmed to the origin', () => {
  assert.equal(macApp.normalizeServerUrl(' https://cg.example.org/admin?x=1 '), 'https://cg.example.org');
  assert.equal(macApp.normalizeServerUrl('https://cg.example.org:8443'), 'https://cg.example.org:8443');
  for (const bad of ['http://cg.example.org', 'cg.example.org', "https://a'b.org", 'https://u:p@cg.example.org', '', null]) {
    assert.equal(macApp.normalizeServerUrl(bad), null, String(bad));
  }
});

test('enrollment key comparison', () => {
  assert.equal(macApp.keyMatches('abc123', 'abc123'), true);
  for (const bad of ['abc124', '', undefined, ['abc123']]) assert.equal(macApp.keyMatches(bad, 'abc123'), false);
});

test('the profile is filled in and escaped', () => {
  const profile = macApp.buildProfile({ config, teamId: 'TEAM123456' });
  assert.doesNotMatch(profile, /CLASSGUARD_|undefined/);
  assert.match(profile, /<string>https:\/\/classguard\.example\.org<\/string>/);
  assert.match(profile, /Smith &amp; Sons &lt;High&gt;/);
  assert.match(profile, /<key>GateEnabled<\/key><true\/>/);
  assert.match(profile, /<key>GateLocation<\/key><false\/>/);
  assert.match(macApp.buildProfile({ config: { ...config, gate_location: true }, teamId: 'T' }), /<key>GateLocation<\/key><true\/>/);
  assert.equal(profile.match(/TEAM123456/g).length, 3);
});

test('the profile has its version in its name, and always the same identifier', { skip: !macApp.release && 'no installer in this build' }, () => {
  const name = macApp.profileName(2);
  const profile = macApp.buildProfile({ config, teamId: 'T', name });
  assert.ok(profile.includes(`<key>PayloadDisplayName</key><string>ClassGuard MDM Profile v${macApp.release.version}-2</string>`));
  assert.match(profile, /<key>PayloadIdentifier<\/key><string>org\.classguard\.mac\.profile<\/string>/);
  assert.equal(macApp.profileHash(config), macApp.profileHash({ ...config }));
  assert.notEqual(macApp.profileHash(config), macApp.profileHash({ ...config, site_filter: true }));
});

test('the install script is valid bash', () => {
  const script = macApp.buildInstallScript({ config, teamId: 'TEAM123456' });
  assert.doesNotMatch(script, /undefined/);
  assert.equal(spawnSync('bash', ['-n'], { input: script }).status, 0);
});

test('the built-in installer matches its release file', { skip: !macApp.release && 'no installer in this build' }, () => {
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(macApp.PACKAGE_PATH)).digest('hex');
  assert.equal(sha256, macApp.release.sha256);
  // A changed app has to be built and signed again before it can ship.
  const info = fs.readFileSync(require('node:path').join(__dirname, '../../mac-app/packaging/Info.plist'), 'utf8');
  assert.equal(info.match(/<key>CFBundleShortVersionString<\/key><string>([^<]+)/)[1], macApp.release.version);
  assert.match(macApp.release.team_id, /^[A-Z0-9]{10}$/);
});
