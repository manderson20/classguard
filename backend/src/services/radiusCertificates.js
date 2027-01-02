// Certificate-based Wi-Fi sign-in (EAP-TLS) for school devices.
//
//   1. An MDM installs the profile from buildAppleProfile(). The device makes a
//      key and asks for a certificate named after its serial number, through
//      nginx's /scep-wifi/ to the scep container.
//   2. The scep container asks verifyRequest() before it signs anything.
//   3. On Wi-Fi, FreeRADIUS checks the certificate against the Wi-Fi CA, then
//      asks /authorize-cert, which uses checkDevice().
//
// There is no revocation list. The device's status in Devices / NAC is checked
// on every sign-in, so blocking it there does that job.
const crypto = require('crypto');
const forge  = require('node-forge');
const { pool } = require('../db');
const siteMove = require('./siteMove');

const sha256 = (v) => crypto.createHash('sha256').update(v).digest();

const normaliseSerial = (v) => String(v || '').trim().toUpperCase() || null;

async function getConfig() {
  const { rows } = await pool.query('SELECT * FROM radius_cert_config');
  return rows[0] || { enabled: false };
}

// FreeRADIUS presents the Let's Encrypt certificate, so this is both the name
// devices check for and the address they enroll at. Null without one.
async function getServerName() {
  const { rows } = await pool.query(
    `SELECT domain FROM tls_config
     WHERE enabled AND domain IS NOT NULL AND cert_pem IS NOT NULL AND privkey_pem IS NOT NULL LIMIT 1`
  );
  return rows[0]?.domain || null;
}

// The names devices accept: both during a change of address, so that one new copy of
// the profile works before and after it.
async function getServerNames() {
  const main = await getServerName();
  return main ? [...new Set([main, ...await siteMove.names()])] : [];
}

const scepUrl = (serverName) => `https://${serverName}/scep-wifi/`;

// What still has to be set up, as a sentence for the admin, or null.
function missingSetup(cfg, serverName) {
  if (!cfg.ca_cert_pem) return 'Create the certificate authority first.';
  if (!cfg.ssid) return 'Enter the name of the Wi-Fi network first.';
  if (!serverName) return "Set up HTTPS with a Let's Encrypt certificate first. Devices use it to check that they are talking to your server.";
  return null;
}

// → { device, reason }. A device may connect when reason is null. One serial
// can have several rows (Wi-Fi and Ethernet addresses); any blocked one counts.
async function checkDevice(serial) {
  if (!serial) return { device: null, reason: 'certificate has no serial number' };
  const { rows } = await pool.query(
    `SELECT d.id, d.status, d.assigned_vlan
     FROM radius_devices d
     WHERE d.id IN (SELECT device_id FROM radius_device_sources
                    WHERE upper(source_extra->>'serial') = $1)
     ORDER BY CASE d.status WHEN 'blocked' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
              d.assigned_vlan NULLS LAST, d.id`,
    [serial]
  );
  const device = rows[0] || null;
  if (!device) return { device, reason: 'unknown device: serial number is not in the device list' };
  if (device.status === 'blocked') return { device, reason: 'device is blocked' };
  if (device.status !== 'approved') return { device, reason: 'device pending approval' };
  return { device, reason: null };
}

// Reads a certificate request. Returns null for anything that isn't a properly
// signed RSA request.
function parseRequest(der) {
  try {
    const csr = forge.pki.certificationRequestFromAsn1(forge.asn1.fromDer(forge.util.createBuffer(der)));
    if (!csr.verify()) return null;
    return {
      names:     csr.subject.attributes.filter(a => a.name === 'commonName').map(a => a.value),
      challenge: csr.getAttribute({ name: 'challengePassword' })?.value || '',
      keyBits:   csr.publicKey.n.bitLength(),
    };
  } catch { return null; }
}

// → a reason to refuse, or null to let it be signed. Anyone on the internet can
// get here, so nothing is recorded until the challenge has been checked.
async function verifyRequest(der) {
  const cfg = await getConfig();
  if (!cfg.enabled || !cfg.scep_challenge) return 'certificate sign-in is turned off';
  const request = Buffer.isBuffer(der) ? parseRequest(der) : null;
  if (!request) return 'not a valid certificate request';
  if (!crypto.timingSafeEqual(sha256(request.challenge), sha256(cfg.scep_challenge))) return 'wrong challenge';

  const serial = request.names.length === 1 ? normaliseSerial(request.names[0]) : null;
  const { device, reason: deviceReason } = await checkDevice(serial);
  let reason = deviceReason;
  if (request.keyBits < 2048) reason = 'key is shorter than 2048 bits';
  if (serial?.includes('%')) reason = 'the MDM did not fill in the serial number';
  await pool.query(
    `INSERT INTO radius_cert_requests (serial_number, device_id, result, reason) VALUES ($1, $2, $3, $4)`,
    [(serial || '(none)').slice(0, 100), device?.id || null, reason ? 'refused' : 'issued', reason]
  );
  return reason;
}

const escapeXml = (v) => String(v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// The same settings always give the same IDs, so uploading a new copy to the
// MDM updates the profile on devices. A new CA gives new IDs, so they enroll
// again.
function stableUuid(...parts) {
  const h = sha256(parts.join('\n')).toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`.toUpperCase();
}

// %SerialNumber% is Mosyle's and Apple Profile Manager's name for it. The MDM
// fills it in for each device.
function buildAppleProfile({ ssid, serverNames, challenge, caCertPem }) {
  const [serverName] = serverNames;
  const id = (part) => stableUuid(part, serverName, caCertPem);
  const scepId = id('scep');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadVersion</key><integer>1</integer>
  <key>PayloadIdentifier</key><string>org.classguard.wifi</string>
  <key>PayloadUUID</key><string>${id('profile')}</string>
  <key>PayloadDisplayName</key><string>ClassHawk Wi-Fi (${escapeXml(ssid)})</string>
  <key>PayloadDescription</key><string>Signs this school device in to Wi-Fi with its own certificate.</string>
  <key>PayloadScope</key><string>System</string>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadType</key><string>com.apple.security.scep</string>
      <key>PayloadVersion</key><integer>1</integer>
      <key>PayloadIdentifier</key><string>org.classguard.wifi.certificate</string>
      <key>PayloadUUID</key><string>${scepId}</string>
      <key>PayloadDisplayName</key><string>Device certificate</string>
      <key>PayloadContent</key>
      <dict>
        <key>URL</key><string>${escapeXml(scepUrl(serverName))}</string>
        <key>Subject</key>
        <array><array><array><string>CN</string><string>%SerialNumber%</string></array></array></array>
        <key>Challenge</key><string>${escapeXml(challenge)}</string>
        <key>Key Type</key><string>RSA</string>
        <key>Keysize</key><integer>2048</integer>
        <key>Key Usage</key><integer>5</integer>
        <key>KeyIsExtractable</key><false/>
      </dict>
    </dict>
    <dict>
      <key>PayloadType</key><string>com.apple.wifi.managed</string>
      <key>PayloadVersion</key><integer>1</integer>
      <key>PayloadIdentifier</key><string>org.classguard.wifi.network</string>
      <key>PayloadUUID</key><string>${id('wifi')}</string>
      <key>PayloadDisplayName</key><string>Wi-Fi (${escapeXml(ssid)})</string>
      <key>SSID_STR</key><string>${escapeXml(ssid)}</string>
      <key>HIDDEN_NETWORK</key><false/>
      <key>AutoJoin</key><true/>
      <key>EncryptionType</key><string>WPA2</string>
      <key>SetupModes</key><array><string>System</string></array>
      <key>PayloadCertificateUUID</key><string>${scepId}</string>
      <key>EAPClientConfiguration</key>
      <dict>
        <key>AcceptEAPTypes</key><array><integer>13</integer></array>
        <key>TLSTrustedServerNames</key><array>${serverNames.map(n => `<string>${escapeXml(n)}</string>`).join('')}</array>
        <key>TLSMinimumVersion</key><string>1.2</string>
      </dict>
    </dict>
  </array>
</dict>
</plist>
`;
}

module.exports = {
  getConfig, getServerName, getServerNames, scepUrl, missingSetup, normaliseSerial,
  checkDevice, parseRequest, verifyRequest, buildAppleProfile,
};
