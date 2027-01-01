/**
 * Keepalived / VRRP config generator.
 *
 * Architecture:
 *   - Each ClassGuard node has its own real IP (used for DNS — every node's
 *     IP is listed in DHCP option 6 so DNS is natively redundant across
 *     however many nodes are in the cluster, not just two).
 *   - The VIP floats between nodes via VRRP and is used for:
 *       RADIUS (1812/1813), DHCP (67), ClassGuard web UI (80/443)
 *   - VRRP itself has no concept of "primary/secondary" — every node runs as
 *     BACKUP and advertises a priority; whichever live node has the highest
 *     one becomes MASTER. See withVrrpPriority.
 *   - The primary holds the VIP whenever it works, because only its database
 *     can be written to. It takes the VIP back by itself when it returns.
 *   - An old primary that another server took over from must not: its health
 *     check fails from the moment the host starts until the API has found out
 *     (services/replaced.js), and then keepalived is turned off.
 *   - Keepalived monitors FreeRADIUS health and demotes if the process dies.
 *   - Switches/APs should ALSO be configured with another node's real IP as
 *     a fallback RADIUS server (belt-and-suspenders, sub-5s failover).
 */

const { pool } = require('../db');
const { oneLine, word, radiusName, radiusValue, hasControl } = require('./hostConfig');

async function getHaConfig() {
  const { rows } = await pool.query('SELECT * FROM radius_ha_config LIMIT 1');
  return rows[0] || {};
}

// Strips the plaintext VRRP auth password before a config row goes back to
// the browser in an API response — ha.js's GET/PUT /vrrp and radius.js's
// GET/PUT /ha both edit this same radius_ha_config row and both round-tripped
// the raw secret to the client. Callers that actually need the real value
// to generate deployable config text (buildConfigBundle/buildVrrpOnlyBundle,
// downloaded directly as keepalived.conf) must NOT use this — only the
// editing-UI JSON endpoints should.
function redactHaConfig(cfg) {
  if (!cfg) return cfg;
  const { vrrp_auth_password, ...safe } = cfg;
  return { ...safe, vrrp_auth_password_set: !!vrrp_auth_password };
}

// Adds vrrp_priority. The primary comes first, whatever its number, then the
// others by failover_priority. The numbers are spread over less than a failed
// health check takes off (60), so a server with a problem always ranks below
// every healthy one.
function withVrrpPriority(nodes) {
  const first  = (n) => (n.ha_role === 'primary' ? 1 : 0);
  const ranked = [...nodes].sort((a, b) => first(b) - first(a)
    || b.failover_priority - a.failover_priority
    || String(a.node_id).localeCompare(String(b.node_id)));
  const step = Math.max(1, Math.min(10, Math.floor(55 / Math.max(1, ranked.length - 1))));
  return ranked.map((n, i) => ({ ...n, vrrp_priority: Math.max(1, 200 - i * step) }));
}

async function getNodes() {
  const { rows } = await pool.query(
    `SELECT id, node_id, hostname, api_url, ha_role, failover_priority
     FROM nodes WHERE is_active = true`
  );
  return withVrrpPriority(rows);
}

// nodeRow: a row from getNodes() — its vrrp_priority drives VRRP
// election. Every node is generated identically (state BACKUP, its own
// priority) — there is no separate "primary" template anymore.
function generateKeepalived(cfg, nodeRow) {
  const vip     = word(cfg.vip_address, 'YOUR_VIP_ADDRESS');
  const prefix  = word(cfg.vip_prefix_len, 24);
  const iface   = word(cfg.vip_interface, 'eth0');
  const inst    = word(cfg.vrrp_instance_name, 'CLASSGUARD_APPS');
  const vrid    = word(cfg.vrrp_virtual_router_id, 51);
  const advt    = word(cfg.vrrp_advert_int, 1);
  const authpw  = word(cfg.vrrp_auth_password, 'CHANGE_ME');
  const prio    = nodeRow?.vrrp_priority || 100;
  const nodeId  = word(nodeRow?.node_id, 'UNKNOWN');

  // Health checks are opt-in per service so a school running only the web UI
  // (no FreeRADIUS) doesn't fail over on a check for a process that's never running.
  const trackApi     = cfg.track_classguard_api !== false; // default on
  const trackRadius  = cfg.track_freeradius === true;      // default off

  const scripts = [];
  if (trackApi) {
    scripts.push({
      name: 'check_classguard_api',
      block: `vrrp_script check_classguard_api {
    script "/usr/bin/curl -sf http://localhost:3001/health/shared-address -o /dev/null"
    interval 2
    weight   -60    # drop priority by 60 if the ClassGuard API is unreachable → triggers failover
    rise     5      # works for 10 seconds before it takes the address back
    fall     2
    init_fail       # a server that just started has to show first that it may hold the address
}`,
    });
  }
  if (trackRadius) {
    scripts.push({
      name: 'check_freeradius',
      block: `vrrp_script check_freeradius {
    # NOT pidof: on Ubuntu pidof is a symlink to killall5, and under
    # enable_script_security keepalived execs it in a way that reaches
    # killall5 without pidof's argv[0] — it prints usage and exits non-zero
    # on every run, permanently docking this script's weight on a healthy
    # node (observed as three weeks of killall5 spam in the journal and
    # both nodes running 60 below their configured priority).
    script "/usr/bin/systemctl is-active --quiet freeradius"
    interval 2
    weight   -60    # drop priority by 60 if FreeRADIUS is down → triggers failover
    rise     2
    fall     2
}`,
    });
  }

  const scriptBlocks = scripts.map(s => s.block).join('\n\n');
  const trackScript  = scripts.length
    ? `\n    track_script {\n${scripts.map(s => `        ${s.name}`).join('\n')}\n    }\n`
    : '';

  return `# Keepalived configuration — ClassGuard node "${nodeId}" (priority ${prio})
# Generated by ClassGuard on ${new Date().toISOString()}
#
# Deploy to: /etc/keepalived/keepalived.conf
# Install:   apt-get install keepalived
# Enable:    systemctl enable --now keepalived
#
# IP layout:
#   Every node's real IP: used for DNS (DHCP option 6 lists every node's IP,
#     not just one — DNS is natively N-way redundant) and as a direct RADIUS
#     fallback target on switches/APs.
#   VIP (${vip}): ClassGuard UI${trackRadius ? ', RADIUS, DHCP' : ''} — floats to whichever node currently
#     has the highest priority among the live cluster members.
#   This is also the single hostname/IP a TLS certificate should be issued for —
#   it never needs to move with the active node, so one cert (and one public DNS
#   record) covers the whole cluster.
#
# Failover order: every node here runs state BACKUP and lets VRRP's own
# priority election decide MASTER — there is no separate primary template.
# The primary has the highest priority and takes the address back when it returns.

global_defs {
   router_id CLASSGUARD_${nodeId.toUpperCase()}
   script_user root
   enable_script_security
}
${scriptBlocks ? '\n' + scriptBlocks + '\n' : ''}
vrrp_instance ${inst} {
    state     BACKUP
    interface ${iface}
    virtual_router_id ${vrid}
    priority  ${prio}
    advert_int ${advt}
${trackApi ? '' : `    nopreempt   # without the API check, an old primary that was replaced can't be told apart\n`}
    authentication {
        auth_type PASS
        auth_pass ${authpw}
    }

    virtual_ipaddress {
        ${vip}/${prefix} dev ${iface}
    }
${trackScript}
    # Notify ClassGuard when role changes
    notify_master  "/etc/keepalived/notify.sh MASTER"
    notify_backup  "/etc/keepalived/notify.sh BACKUP"
    notify_fault   "/etc/keepalived/notify.sh FAULT"
}
`;
}

function generateNotifyScript() {
  return `#!/bin/bash
# /etc/keepalived/notify.sh
# Notifies ClassGuard API when this node's VRRP role changes. Always talks
# to THIS node's own API on localhost — it knows its own node_id and has
# the correct (replicated) credentials to relay on to the primary if this
# node isn't the primary itself. See ha.js's /vrrp-local.
STATE=$1

curl -sf -X POST "http://localhost:3001/api/v1/ha/vrrp-local" \\
  -H "Content-Type: application/json" \\
  -d "{\\"state\\":\\"$STATE\\"}" || true

logger "ClassGuard VRRP state changed to $STATE"
`;
}

function generateFreeRadiusClients(nasRows) {
  const blocks = nasRows.map(n => {
    // FreeRADIUS refuses the whole file over one secret like this.
    if (!n.shared_secret || hasControl(n.shared_secret)) {
      return `\n# ${oneLine(n.name)} left out: its secret is empty or has a line break. Set it again in ClassGuard.`;
    }
    const vendor = radiusName(n.vendor, 'other').toLowerCase();
    return `
client ${radiusName(n.shortname || n.name)} {
    ipaddr  = ${word(n.ip_address)}
    secret  = ${radiusValue(n.shared_secret)}
    vendor  = ${vendor === 'other' ? 'cisco' : vendor}
    # ${oneLine(n.name)}${n.description ? ' — ' + oneLine(n.description) : ''}
}`;
  }).join('\n');

  return `# FreeRADIUS clients.conf — generated by ClassGuard
# Deploy to: /etc/freeradius/3.0/clients.conf
# Regenerate any time you add/remove NAS clients in ClassGuard.
${blocks}
`;
}

function generateFreeRadiusRestMod(apiUrl) {
  return `# FreeRADIUS rlm_rest module — generated by ClassGuard
# Deploy to: /etc/freeradius/3.0/mods-available/rest
# Enable:    ln -s ../mods-available/rest mods-enabled/rest

rest {
    connect_uri = "${apiUrl || 'http://localhost:3001'}"

    connect_timeout = 4.0
    timeout         = 8.0

    # The X-Internal-Secret header is NOT configured here — rlm_rest in
    # FreeRADIUS 3.x has no per-section header config. It is injected
    # per-request via "update control { &REST-HTTP-Header += ... }" in the
    # virtual server (sites-available/classguard) before every rest call.
    # Required because this server calls the API through the Docker port
    # mapping, so the API sees the bridge-gateway IP, not 127.0.0.1, and
    # the localhost bypass never applies.

    # Authorization phase — MAB device check OR user lookup
    authorize {
        uri    = "\${..connect_uri}/api/v1/radius/authorize"
        method = 'post'
        body   = 'json'
    }

    # Authentication phase — EAP-TTLS/PAP → Google Secure LDAP
    authenticate {
        uri    = "\${..connect_uri}/api/v1/radius/authenticate"
        method = 'post'
        body   = 'json'
    }

    # Accounting — session tracking
    accounting {
        uri    = "\${..connect_uri}/api/v1/radius/accounting"
        method = 'post'
        body   = 'json'
    }

    pool {
        start    = 5
        min      = 4
        max      = 32
        spare    = 3
        uses     = 0
        lifetime = 0
        idle_timeout = 60
    }
}

# Second instance for certificate sign-ins (server check-eap-tls). rlm_rest
# picks the URL by section name, so a different URL in authorize needs its own
# instance. No connections are opened until it is used.
rest rest_cert {
    connect_uri = "${apiUrl || 'http://localhost:3001'}"
    connect_timeout = 4.0
    timeout         = 8.0

    authorize {
        uri    = "\${..connect_uri}/api/v1/radius/authorize-cert"
        method = 'post'
        body   = 'json'
    }

    pool {
        start    = 0
        min      = 0
        max      = 32
        spare    = 1
        uses     = 0
        lifetime = 0
        idle_timeout = 60
    }
}
`;
}

function generateFreeRadiusVirtualServer(secret, { certAuth = false } = {}) {
  // rlm_rest consumes (and removes) all control:REST-HTTP-Header pairs on
  // each call, so the header must be re-added before every individual
  // `rest` invocation — one update at the top of authorize would only
  // survive until the first call.
  const setSecret = `update control { &REST-HTTP-Header += "X-Internal-Secret: ${secret || ''}" }`;
  return `# FreeRADIUS virtual server — generated by ClassGuard
# Deploy to: /etc/freeradius/3.0/sites-available/classguard
# Enable:    ln -s ../sites-available/classguard sites-enabled/classguard
# Disable:   rm sites-enabled/default sites-enabled/inner-tunnel
#
# Auth flow:
#   EAP-TTLS user WiFi via Google Workspace — two inner variants:
#     GTC (manual joins; iOS/macOS/Android):  inner-tunnel eap → gtc →
#       Auth-Type rest → /authenticate (policy check + LDAP bind)
#     PAP (profiles/eapol_test): authorize REST sets Auth-Type = rest →
#       /authenticate (policy check + LDAP bind)
#
#   MAB (device WiFi — Calling-Station-Id = MAC address):
#     authorize  → ClassGuard checks radius_devices → Accept/Reject + VLAN attrs
#
#   EAP-TLS (device certificate, when turned on in RADIUS / NAC > Certificates):
#     eap checks the certificate against the Wi-Fi CA → check-eap-tls →
#     /authorize-cert checks the device is approved → Accept/Reject + VLAN attrs

server classguard {
    listen {
        type      = auth
        ipaddr    = *
        port      = 1812
        limit { max_connections = 256 }
    }

    listen {
        type      = acct
        ipaddr    = *
        port      = 1813
        limit { max_connections = 64 }
    }

    authorize {
        # Detect MAB: User-Name looks like a MAC address. MAB never carries
        # EAP, and a certificate's serial number can happen to look like one.
        if (!&EAP-Message && &User-Name =~ /^([0-9a-f]{2}[:-]?){5}[0-9a-f]{2}$/i) {
            update control { Auth-Type := Accept }
            ${setSecret}
            rest  # ClassGuard MAB check
        } else {
            # eap returns ok for some EAP messages but *updated* for others
            # (EAP-TLS, or a device asking for a different method). REST must
            # not run for those either: its Auth-Type reply would replace eap.
            eap { ok = return }
            if (!&EAP-Message) {
                ${setSecret}
                rest  # ClassGuard user lookup
            }
        }
    }

    authenticate {
        # Same verdict→rcode mapping as the inner-tunnel (see there for why).
        Auth-Type rest {
            ${setSecret}
            rest
            if (&control:Auth-Type == Accept) {
                ok
            }
            elsif (&control:Auth-Type == Reject) {
                reject
            }
        }
        Auth-Type eap {
            eap
        }
    }

    accounting {
        ${setSecret}
        rest
    }

    session { }
    post-auth {
        if (&reply:Tunnel-Type == VLAN) {
            update reply {
                Tunnel-Medium-Type = IEEE-802
            }
        }
        Post-Auth-Type REJECT { }
    }
}

server inner-tunnel {
    listen {
        ipaddr    = 127.0.0.1
        port      = 18120
        type      = auth
    }

    authorize {
        # Inner EAP (TTLS proposes GTC — the profile-less iPhone path):
        # the eap module owns these requests. It returns ok for the
        # identity round but *updated* for the GTC response, so the
        # ok = return short-circuit alone can't keep REST away — gate the
        # REST pass on EAP-Message too, or its control:Auth-Type = rest
        # reply overwrites Auth-Type eap and the gtc module never runs
        # ("Auth-Type = REST for a request that does not contain a
        # User-Password"). Skipping REST /authorize for EAP requests is
        # safe because gtc.auth_type = rest routes the password to
        # /authenticate, which runs the same policy checks itself.
        eap { ok = return }
        if (!&EAP-Message) {
            ${setSecret}
            rest
            pap
        }
    }

    authenticate {
        # Drives the inner EAP-GTC challenge/response; the gtc module then
        # invokes Auth-Type rest below with User-Password filled in.
        Auth-Type eap {
            eap
        }
        # Runs for both flows — GTC (via gtc.auth_type) and plain TTLS/PAP
        # (via /authorize's control:Auth-Type = rest). Sends the tunneled
        # cleartext password to ClassGuard → Google Secure LDAP bind.
        #
        # rlm_rest returns *updated* whenever it parsed reply attributes —
        # for accepts AND rejects (the API answers HTTP 200 either way and
        # encodes the verdict in control:Auth-Type). eap_gtc treats any
        # rcode other than ok as authentication failure, so map the API's
        # verdict to the section rcode explicitly. A blanket updated→ok
        # would turn wrong-password rejects into accepts; never do that.
        Auth-Type rest {
            ${setSecret}
            rest
            if (&control:Auth-Type == Accept) {
                ok
            }
            elsif (&control:Auth-Type == Reject) {
                reject
            }
        }
        # Kept for completeness: runs only if authorize didn't set Auth-Type
        # (e.g. REST unreachable and a Cleartext-Password were ever present).
        Auth-Type PAP {
            ${setSecret}
            rest
            if (&control:Auth-Type == Accept) {
                ok
            }
            elsif (&control:Auth-Type == Reject) {
                reject
            }
        }
    }
}
${certAuth ? `
# Runs after the eap module has verified a device certificate. The certificate
# proves which device this is; ClassGuard decides whether it may connect.
# Anything other than a clear Accept, including the API being down, is a reject.
server check-eap-tls {
    authorize {
        update control { Auth-Type := Reject }
        ${setSecret}
        rest_cert
        if (&control:Auth-Type == Accept) {
            ok
        }
        else {
            reject
        }
    }
}
` : ''}`;
}

function generateEapMod({ certAuth = false } = {}) {
  return `# FreeRADIUS EAP module config — generated by ClassGuard
# Deploy to: /etc/freeradius/3.0/mods-available/eap
# (replaces the default eap module config)
#
# EAP-TTLS with inner GTC (manual joins) or inner PAP (profiles):
#   - iOS/macOS join manually with no profile — server proposes GTC and
#     the device sends the typed password through the TLS tunnel
#   - Android: manual join with PAP selected, or GTC
#   - No MSCHAPv2, so no PEAP either: it needs password hashes, which
#     Google Secure LDAP never gives out (bind-only)

eap {
    default_eap_type = ttls

    timer_expire    = 60
    ignore_unknown_eap_types = no
    cisco_accounting_username_bug = no
    max_sessions = 4096

    # Inner method for TTLS. GTC = the client types a password and it is
    # sent through the TLS tunnel — the only inner method iOS/macOS agree
    # to on a manual (profile-less) join that still yields a bindable
    # password for Google Secure LDAP. auth_type names the inner-tunnel
    # authenticate block that verifies it: our REST → /authenticate.
    gtc {
        challenge = "Password: "
        auth_type = rest
    }

    tls-config tls-common {
        # Generate with: openssl req -x509 -newkey rsa:4096 -keyout /etc/freeradius/3.0/certs/server.key
        #                        -out /etc/freeradius/3.0/certs/server.crt -days 3650 -nodes
        private_key_file   = \${cadir}/server.key
        certificate_file   = \${cadir}/server.crt
        ca_file            = \${cadir}/ca.crt
        dh_file            = \${cadir}/dh
        cipher_list        = "HIGH"
        tls_min_version    = "1.2"
        ecdh_curve         = "prime256v1"
        cache {
            enable      = yes
            lifetime    = 24
            max_entries = 255
        }
    }

    ttls {
        tls          = tls-common
        # Propose GTC when the client wants an EAP method inside the
        # tunnel (what iPhones do on a manual join). Clients that send
        # plain TTLS/PAP AVPs instead skip this and hit the inner-tunnel
        # pap/REST path directly. copy_request_to_tunnel carries the
        # outer Called-Station-Id in, so SSID policies see the real SSID.
        default_eap_type     = gtc
        copy_request_to_tunnel = yes
        use_tunneled_reply     = yes
        virtual_server         = "inner-tunnel"
    }
${certAuth ? `
    # Device certificates issued by ClassGuard's Wi-Fi CA. This has its own
    # tls-config so that ca_file trusts that CA and nothing else, and no
    # session cache, so a device blocked in ClassGuard can't resume its way in.
    tls-config tls-device {
        private_key_file   = \${cadir}/server.key
        certificate_file   = \${cadir}/server.crt
        ca_file            = \${cadir}/wifi-ca.crt
        dh_file            = \${cadir}/dh
        cipher_list        = "HIGH"
        tls_min_version    = "1.2"
        ecdh_curve         = "prime256v1"
        cache {
            enable = no
        }
    }

    tls {
        tls            = tls-device
        virtual_server = "check-eap-tls"
    }
` : ''}
}
`;
}

function generateInstallScript(apiUrl) {
  return `#!/usr/bin/env bash
# FreeRADIUS install + ClassGuard integration script
# Run on each ClassGuard server: sudo bash install-freeradius.sh
set -euo pipefail

API_URL="${apiUrl || 'http://localhost:3001'}"
FR_DIR="/etc/freeradius/3.0"

echo "Installing FreeRADIUS 3..."
apt-get update -qq
apt-get install -y freeradius freeradius-rest keepalived

echo "Deploying ClassGuard config files..."
# (You downloaded these from ClassGuard → RADIUS → High Availability)
cp clients.conf        $FR_DIR/clients.conf
cp rest                $FR_DIR/mods-available/rest
cp eap                 $FR_DIR/mods-available/eap
cp classguard          $FR_DIR/sites-available/classguard
# These two hold secrets.
chown root:freerad $FR_DIR/clients.conf $FR_DIR/sites-available/classguard
chmod 640          $FR_DIR/clients.conf $FR_DIR/sites-available/classguard

ln -sf $FR_DIR/mods-available/rest   $FR_DIR/mods-enabled/rest
ln -sf $FR_DIR/sites-available/classguard $FR_DIR/sites-enabled/classguard
rm -f  $FR_DIR/sites-enabled/default $FR_DIR/sites-enabled/inner-tunnel

echo "Generating TLS certificate for EAP..."
mkdir -p $FR_DIR/certs
if [[ ! -f $FR_DIR/certs/server.crt ]]; then
  openssl req -x509 -newkey rsa:4096 \\
    -keyout $FR_DIR/certs/server.key \\
    -out    $FR_DIR/certs/server.crt \\
    -days   3650 -nodes \\
    -subj   "/CN=ClassGuard RADIUS/O=School District"
  openssl dhparam -out $FR_DIR/certs/dh 2048
  cp $FR_DIR/certs/server.crt $FR_DIR/certs/ca.crt
  chmod 640 $FR_DIR/certs/server.key
  chown root:freerad $FR_DIR/certs/server.key
fi

# Only present when certificate Wi-Fi sign-in is turned on
if [[ -f wifi-ca.crt ]]; then cp wifi-ca.crt $FR_DIR/certs/wifi-ca.crt; fi

echo "Deploying Keepalived config..."
cp keepalived.conf /etc/keepalived/keepalived.conf
cp notify.sh       /etc/keepalived/notify.sh
chmod +x /etc/keepalived/notify.sh

echo "Starting services..."
systemctl enable freeradius keepalived
systemctl restart freeradius keepalived

echo ""
echo "Done! Verify FreeRADIUS: radiusd -X"
echo "Test auth:  echo 'User-Name = test@school.edu, User-Password = wrong' | radtest test@school.edu wrong localhost 0 testing123"
`;
}

// One keepalived-<node_id>.conf per active node, ordered by failover
// priority (highest/current-primary-candidate first) — replaces the old
// fixed primary/secondary pair so this scales to however many nodes exist.
function buildKeepalivedFiles(cfg, nodes) {
  const files = {};
  for (const node of nodes) {
    files[`keepalived-${node.node_id}.conf`] = generateKeepalived(cfg, node);
  }
  return files;
}

// The CA whose device certificates may join Wi-Fi, or null while that is off.
async function getActiveWifiCa() {
  const { rows } = await pool.query(
    'SELECT ca_cert_pem FROM radius_cert_config WHERE enabled AND ca_cert_pem IS NOT NULL'
  );
  return rows[0]?.ca_cert_pem || null;
}

async function buildConfigBundle() {
  const cfg    = await getHaConfig();
  const nodes  = await getNodes();
  const { rows: nasRows } = await pool.query(
    'SELECT * FROM radius_nas WHERE is_active = true ORDER BY shortname'
  );

  // FreeRADIUS runs on the ClassGuard server itself. Passwords and the secret
  // never cross the network this way.
  const apiUrl   = 'http://localhost:3001';
  const secret   = await require('./radiusSecret').current();
  if (!secret) throw new Error('The secret has not arrived from the primary server yet. Try again in a minute.');
  const wifiCa   = await getActiveWifiCa();
  const certAuth = !!wifiCa;

  return {
    'clients.conf':     generateFreeRadiusClients(nasRows),
    'rest':             generateFreeRadiusRestMod(apiUrl),
    'classguard':       generateFreeRadiusVirtualServer(secret, { certAuth }),
    'eap':              generateEapMod({ certAuth }),
    ...(wifiCa && { 'wifi-ca.crt': wifiCa }),
    ...buildKeepalivedFiles(cfg, nodes),
    'notify.sh':        generateNotifyScript(),
    'install-freeradius.sh':     generateInstallScript(apiUrl),
  };
}

// VIP/VRRP files only — for districts that don't run FreeRADIUS through ClassGuard
async function buildVrrpOnlyBundle() {
  const cfg    = await getHaConfig();
  const nodes  = await getNodes();

  return {
    ...buildKeepalivedFiles(cfg, nodes),
    'notify.sh': generateNotifyScript(),
  };
}

module.exports = {
  getActiveWifiCa,
  buildConfigBundle, buildVrrpOnlyBundle, getHaConfig, getNodes, redactHaConfig,
  generateKeepalived, generateNotifyScript, withVrrpPriority,
  generateFreeRadiusClients, generateFreeRadiusRestMod,
  generateFreeRadiusVirtualServer, generateEapMod,
};
