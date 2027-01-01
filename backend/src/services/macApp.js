// ClassGuard for Mac: the built-in installer, and the profile and script that
// point a Mac at this server. The app's source is in mac-app/.
//
// Apple only lets a Mac with the signing certificate build the installer, so
// packaging/build.sh makes it once per release and saves it in DATA_DIR. It is
// the same for every school. What differs per school is in the profile.
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const { query } = require('../db');

const DATA_DIR     = path.join(__dirname, '../data/mac-app');
const PACKAGE_PATH = path.join(DATA_DIR, 'ClassGuard.pkg');
const PACKAGE_ID   = 'org.classguard.mac.pkg';

// What the downloads are called. The profile's name without underscores is also
// what an MDM and a Mac's list of profiles show.
const packageFile = () => `ClassGuard_Mac_App_v${release.version}.pkg`;
const profileName = (number) => `ClassGuard_MDM_Profile_v${release.version}-${number}`;

// { version, team_id, sha256 }, or null in a build without the installer.
function readRelease() {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'release.json'), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}
const release = readRelease();

// Macs refuse plain HTTP and untrusted certificates, so only https is useful.
function normalizeServerUrl(value) {
  let url;
  try { url = new URL(String(value).trim()); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  // This goes into a shell script, and a URL's host may contain a quote.
  if (!/^[a-z0-9.-]+$/i.test(url.hostname)) return null;
  return url.origin;
}

// The server address and school name are already known to ClassGuard, so an
// admin only sets them here to use something different.
async function getConfig() {
  const { rows: [row] } = await query(
    `SELECT c.*,
       (SELECT value FROM settings WHERE key = 'blockpage_school_name') AS school_name,
       (SELECT domain FROM tls_config WHERE enabled AND domain IS NOT NULL LIMIT 1) AS tls_domain
     FROM mac_app_config c`
  );
  const { school_name, tls_domain, ...config } = row;
  return {
    ...config,
    server_url:        config.server_url || (tls_domain ? normalizeServerUrl(`https://${tls_domain}`) : null),
    organization_name: config.organization_name || school_name || 'Your school',
    overrides:         { server_url: config.server_url, organization_name: config.organization_name },
  };
}

function keyMatches(given, expected) {
  if (typeof given !== 'string' || !expected) return false;
  const digest = (v) => crypto.createHash('sha256').update(v).digest();
  return crypto.timingSafeEqual(digest(given), digest(expected));
}

const escapeXml = (v) => String(v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const packageUrl  = (serverUrl) => `${serverUrl}/api/v1/mac-app/ClassGuard.pkg`;
const manifestUrl = (serverUrl) => `${serverUrl}/api/v1/mac-app/manifest.plist`;

// What the school's profile says, without its name. The same settings give the
// same hash.
const profileHash = (config) =>
  crypto.createHash('sha256').update(buildProfile({ config, teamId: release?.team_id })).digest('hex');

// The identifier never changes, because that is how a new profile replaces the
// old one.
function buildProfile({ config, teamId, name }) {
  const values = {
    CLASSGUARD_TEAM_ID:        teamId,
    CLASSGUARD_SERVER_URL:     config.server_url,
    CLASSGUARD_ENROLLMENT_KEY: config.enrollment_key,
    CLASSGUARD_GATE_ENABLED:   config.gate_enabled ? 'true' : 'false',
    CLASSGUARD_GATE_LOCATION:       config.gate_location ? 'true' : 'false',
    CLASSGUARD_GATE_ADMINISTRATORS: config.gate_administrators ? 'true' : 'false',
    CLASSGUARD_ORGANIZATION:   config.organization_name,
  };
  let profile = fs.readFileSync(path.join(DATA_DIR, 'profile.mobileconfig'), 'utf8');
  // Macs only get the network filter when the school uses it.
  if (!config.site_filter) profile = profile.replace(/ *<!-- SITE FILTER -->[\s\S]*?<!-- END SITE FILTER -->\n/g, '');
  if (name) profile = profile.replace('<string>ClassGuard for Mac</string>', `<string>${escapeXml(name.replaceAll('_', ' '))}</string>`);
  return profile
    .replace(/CLASSGUARD_[A-Z_]+/g, (name) => escapeXml(values[name]));
}

function buildManifest({ serverUrl, version, sha256 }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>items</key>
  <array>
    <dict>
      <key>assets</key>
      <array>
        <dict>
          <key>kind</key><string>software-package</string>
          <key>url</key><string>${escapeXml(packageUrl(serverUrl))}</string>
          <key>sha256</key><string>${escapeXml(sha256)}</string>
        </dict>
      </array>
      <key>metadata</key>
      <dict>
        <key>bundle-identifier</key><string>${PACKAGE_ID}</string>
        <key>bundle-version</key><string>${escapeXml(version)}</string>
        <key>kind</key><string>software</string>
        <key>title</key><string>ClassGuard</string>
      </dict>
    </dict>
  </array>
</dict>
</plist>
`;
}

// Every value put into the script is a URL origin, hex, or a team ID, so none
// of them can contain a quote.
function buildInstallScript({ config, teamId }) {
  return `#!/bin/bash
# Installs or updates ClassGuard for Mac from your ClassGuard server.
# By hand: sudo bash install-classguard.sh. From an MDM: run it as a command.
# Keep this file private. It contains your enrollment key.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run this with sudo."; exit 1; }

prefs=/Library/Preferences/org.classguard.mac
defaults write "$prefs" ServerURL '${config.server_url}'
defaults write "$prefs" EnrollmentKey '${config.enrollment_key}'
defaults write "$prefs" SiteFilter -bool ${config.site_filter ? 'true' : 'false'}
chmod 644 "$prefs.plist"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsS '${manifestUrl(config.server_url)}' -o "$work/manifest.plist"
latest=$(plutil -extract items.0.metadata.bundle-version raw "$work/manifest.plist")
installed=$(defaults read /Applications/ClassGuard.app/Contents/Info CFBundleShortVersionString 2>/dev/null || true)
if [ "$installed" = "$latest" ]; then
  echo "ClassGuard $latest is already installed."
  exit 0
fi

curl -fsS '${packageUrl(config.server_url)}' -o "$work/ClassGuard.pkg"
signature=$(pkgutil --check-signature "$work/ClassGuard.pkg") || { echo "The package signature is not valid."; exit 1; }
case "$signature" in
  *"Developer ID Installer: "*"(${teamId})"*) ;;
  *) echo "The package was not signed by the expected developer."; exit 1 ;;
esac
installer -pkg "$work/ClassGuard.pkg" -target /
echo "ClassGuard $latest is installed."
`;
}

const isOlder = (a, b) => a.localeCompare(b, 'en', { numeric: true }) < 0;
// 0.5.0 was the first version that can be told to update right away.
const canUpdateNow = ({ app_version: version, filter_update: filter }) =>
  !!release && !!version && !isOlder(version, '0.5.0') && (isOlder(version, release.version) || filter === 'waiting');

module.exports = {
  canUpdateNow, getConfig,
  release, PACKAGE_PATH, normalizeServerUrl, keyMatches,
  packageUrl, manifestUrl, buildProfile, profileHash, packageFile, profileName, buildManifest, buildInstallScript,
};
