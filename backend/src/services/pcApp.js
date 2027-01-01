// ClassGuard for Windows and Linux: the built-in programs and the installers
// made from them. The app's source is in pc-app/, and packaging is described in
// its README. The programs are the same for every school. What differs per
// school is its server address and key.
const fs     = require('fs');
const path   = require('path');
const { query } = require('../db');
const { getConfig: getMacConfig } = require('./macAppConfig');

const DATA_DIR  = path.join(__dirname, '../data/pc-app');
const PLATFORMS = { 'windows-amd64': 'classguard.exe', 'linux-amd64': 'classguard' };
const MARK      = 'CLASSGUARD-SETTINGS';

// { version, files: { platform: { sha256, signature } } }, or null in a build
// without the programs. Without a signature, PCs don't update themselves.
function readRelease() {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'release.json'), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}
const release = readRelease();
const filePath = (platform) => path.join(DATA_DIR, PLATFORMS[platform]);

// The address, the school's name and when app use is recorded are shared with
// the Mac app, so a school sets them once.
async function getConfig() {
  const [{ rows: [config] }, shared] = await Promise.all([query('SELECT * FROM pc_app_config'), getMacConfig()]);
  return { ...config, server_url: shared.server_url, app_use_mode: shared.app_use_mode };
}

// Who an account on a PC is. The email address decides. With match_names, so
// does a name that fits exactly one person here.
async function findUser({ email, name, matchNames }) {
  if (email) {
    const { rows: [user] } = await query('SELECT id, role FROM users WHERE is_active AND LOWER(email) = LOWER($1)', [email]);
    if (user) return user;
  }
  const short = (email || name || '').split('\\').pop().split('@')[0];
  if (!matchNames || !short) return null;
  const { rows } = await query(
    "SELECT id, role FROM users WHERE is_active AND LOWER(split_part(email, '@', 1)) = LOWER($1) LIMIT 2", [short]
  );
  return rows.length === 1 ? rows[0] : null;
}

const settings = ({ server_url, enrollment_key }) => JSON.stringify({ server_url, enrollment_key });

// The Windows program reads the school's settings from its own end.
function windowsInstaller(config) {
  const added  = Buffer.from(settings(config));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(added.length);
  return Buffer.concat([fs.readFileSync(filePath('windows-amd64')), added, length, Buffer.from(MARK)]);
}

// Every value in here is a URL origin or hex, so none can contain a quote.
function linuxInstaller(config) {
  return `#!/bin/sh
# Installs or updates ClassGuard for Linux from your ClassGuard server.
# Run it with: sudo sh install-classguard.sh
# Keep this file private. It contains your enrollment key.
set -eu
[ "$(id -u)" -eq 0 ] || { echo "Run this with sudo."; exit 1; }
[ "$(uname -m)" = x86_64 ] || { echo "ClassGuard needs a computer with an Intel or AMD processor (64-bit)."; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
from='${config.server_url}/api/v1/pc-app/download/linux-amd64'
if command -v curl >/dev/null; then curl -fsS "$from" -o "$work/classguard"
elif command -v wget >/dev/null; then wget -q "$from" -O "$work/classguard"
else echo "Install curl first."; exit 1
fi
echo '${release.files['linux-amd64'].sha256}  '"$work/classguard" | sha256sum -c - >/dev/null \\
  || { echo "The download is not complete, or your server was updated since this file was made. Download this file again."; exit 1; }
chmod 755 "$work/classguard"
CLASSGUARD_SERVER='${config.server_url}' CLASSGUARD_KEY='${config.enrollment_key}' "$work/classguard" install
`;
}

const installers = {
  windows: (config) => ({ content: windowsInstaller(config), name: `ClassGuard_Windows_App_v${release.version}.exe`, type: 'application/vnd.microsoft.portable-executable' }),
  linux:   (config) => ({ content: linuxInstaller(config), name: 'install-classguard.sh', type: 'text/x-shellscript' }),
};

const isOlder = (a, b) => a.localeCompare(b, 'en', { numeric: true }) < 0;
const canUpdateItself = (platform) => !!release?.files[platform]?.signature;
const canUpdateNow = ({ app_version: version, system }) =>
  !!version && canUpdateItself(`${system}-amd64`) && isOlder(version, release.version);


module.exports = { release, PLATFORMS, filePath, getConfig, findUser, windowsInstaller, installers, canUpdateItself, canUpdateNow };
