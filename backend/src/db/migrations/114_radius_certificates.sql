-- Certificate-based Wi-Fi sign-in (EAP-TLS) for school devices.
-- See services/radiusCertificates.js.

-- One row. The CA is separate from vpn_config's: the VPN trusts every
-- certificate its CA signed, so sharing it would give Wi-Fi devices VPN access.
CREATE TABLE IF NOT EXISTS radius_cert_config (
  id                 BOOLEAN     PRIMARY KEY DEFAULT true CHECK (id),
  enabled            BOOLEAN     NOT NULL DEFAULT false,
  ssid               TEXT,
  ca_cert_pem        TEXT,
  ca_private_key_pem TEXT,
  scep_challenge     TEXT,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO radius_cert_config DEFAULT VALUES ON CONFLICT DO NOTHING;

-- Every certificate request that had the right challenge.
CREATE TABLE IF NOT EXISTS radius_cert_requests (
  id            BIGSERIAL   PRIMARY KEY,
  serial_number TEXT        NOT NULL,
  device_id     UUID        REFERENCES radius_devices(id) ON DELETE SET NULL,
  result        TEXT        NOT NULL CHECK (result IN ('issued', 'refused')),
  reason        TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_radius_cert_requests_time   ON radius_cert_requests(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_radius_cert_requests_serial ON radius_cert_requests(serial_number);

-- Certificate sign-ins look devices up by serial number.
CREATE INDEX IF NOT EXISTS idx_rds_serial ON radius_device_sources (upper(source_extra->>'serial'));

-- Help article. As in migration 107, only updated while it still has the text
-- ClassGuard shipped, so a school's edits are kept.
UPDATE kb_articles SET content_version = '0.26.0', updated_at = NOW(), content =
  $kb$FreeRADIUS integration for WiFi authentication and network access control — which device or user is allowed onto which VLAN/SSID, independent of content filtering itself.

Participates in the same HA failover as the rest of the stack — a VRRP role change moves RADIUS service along with everything else.

**Sessions** lists the devices connected right now. **Disconnect** tells the network equipment to drop a device, and the session is only marked ended once that's confirmed. The device can sign in again; to keep it off the network, block it.

- UniFi Wi-Fi devices are disconnected through the UniFi controller, so its account under **Integrations** needs Full Management of the Network app.
- Other equipment needs RADIUS disconnect turned on (also called CoA or dynamic authorization), with this server allowed to send it. If it doesn't use port 3799, change the **Disconnect port** of its NAS client.
- If the equipment refuses or doesn't answer, the page says why. **Remove from list anyway** clears a leftover session without disconnecting anything.

**Certificates** lets managed Macs and iPads join Wi-Fi with their own certificate, so nobody types a password. To set it up, a super admin:

1. Sets up HTTPS with a Let's Encrypt certificate, if that isn't done yet.
2. Creates the certificate authority on the **Certificates** tab, enters the Wi-Fi network's name and clicks **Turn on**. The network must use WPA2 or WPA3 Enterprise with ClassGuard as its RADIUS server.
3. Downloads the Apple profile, adds it to the MDM as a custom profile, and assigns it to one test device before the rest. The device needs another network connection to get its certificate.

- Only devices with the status **approved** in **Devices / NAC** can get a certificate or connect. They're found by serial number, so sync your devices first.
- To cut off a lost device, block it there. Use **Disconnect** under **Sessions** if it's connected right now.
- The profile contains a code that lets a device ask for a certificate, so keep it private. If it leaks, replace the certificate authority. Every device then needs the new profile.
- If a device doesn't connect, look at **Certificate requests** on that tab, then at **Auth Log**.$kb$
WHERE slug = 'radius' AND md5(content) = '78ec9fdcff1c494aec1ee59aa7d02e41';
