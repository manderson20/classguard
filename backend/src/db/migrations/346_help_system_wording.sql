-- System in the help articles: the time server's new name, button and
-- permission names in Title Case, and the steps that used to be long notes on
-- the pages. Only changes text that is still what ClassGuard shipped, so what a
-- school edited itself stays.
UPDATE kb_articles SET title = 'Time Server (NTP)', content_version = '0.79.2', updated_at = NOW()
WHERE slug = 'ntp' AND title = 'NTP';

DO $$
DECLARE c TEXT[];
BEGIN
  FOREACH c SLICE 1 IN ARRAY ARRAY[
    -- Permissions
    ARRAY['lost-mode', '**Choose when Macs report location**', '**Choose When Macs Report Location**'],
    ARRAY['my-classes', '"Classroom tools for any class"', '"Classroom Tools for Any Class"'],
    ARRAY['my-classes', '"Ask for an unblock"', '"Ask for an Unblock"'],
    ARRAY['mac-app', '**Pause Mac setup**', '**Pause Mac Setup**'],
    ARRAY['mac-app', '**Update Macs now**', '**Update Macs Now**'],
    ARRAY['my-filters', '"Device controls"', '"Device Controls"'],
    ARRAY['roles-permissions', '**All classes**', '**All Classes**'],
    ARRAY['roles-permissions', '**Classroom tools for any class**', '**Classroom Tools for Any Class**'],
    ARRAY['roles-permissions', 'under **Account types**', 'under **Account Types**'],
    ARRAY['roles-permissions', '**Built-in roles.**', '**Built-In Roles.**'],
    ARRAY['roles-permissions', '**Extra roles.**', '**Extra Roles.**'],
    ARRAY['roles-permissions', 'changing the HA cluster', 'changing anything under **High Availability**'],
    ARRAY['import-websites', '"Import website lists"', '"Import Website Lists"'],
    ARRAY['ai-chats', '**AI chats: students**', '**AI Chats: Students**'],
    ARRAY['ai-chats', '**AI chats: staff**', '**AI Chats: Staff**'],
    ARRAY['ai-chats', '**AI chat recording**', '**AI Chat Recording**'],
    ARRAY['passive-mode', '"Passive Mode results"', '"Passive Mode Results"'],
    ARRAY['passive-mode', '"Passive Mode test classes"', '"Passive Mode Test Classes"'],
    ARRAY['users', '**Turn accounts back on**', '**Turn Accounts Back On**'],
    ARRAY['pc-app', '**Update Windows & Linux PCs now**', '**Update Windows & Linux PCs Now**'],
    ARRAY['staff-override-codes', '**Pause Mac setup**', '**Pause Mac Setup**'],
    ARRAY['staff-override-codes', '**Device controls**', '**Device Controls**'],
    ARRAY['radius', '**Change NAS secrets in bulk**', '**Change NAS Secrets in Bulk**'],

    -- Buttons, fields and pages
    ARRAY['lost-mode', '**Mark lost**', '**Mark Lost**'],
    ARRAY['lost-mode', '**Mark found**', '**Mark Found**'],
    ARRAY['lost-mode', '**Erase now**', '**Erase Now**'],
    ARRAY['ha-cluster', '**Not encrypted yet**', '**Not Encrypted Yet**'],
    ARRAY['ha-cluster', '**Fail over if the ClassGuard API stops responding**', '**Fail Over If the ClassGuard API Stops Responding**'],
    ARRAY['roster-sync', '**Add school**', '**Add School**'],
    ARRAY['roster-sync', '**Recompute now**', '**Recompute Now**'],
    ARRAY['radius', '**Re-test connection**', '**Re-Test Connection**'],
    ARRAY['bell-schedule', '**Period label**', '**Period Label**'],
    ARRAY['integrations', '- **IPAM Import:** a one-time move from phpIPAM.', '- **phpIPAM Import:** a one-time move from phpIPAM.'],
    ARRAY['ipam', '**Integrations > IPAM Import**', '**Integrations > phpIPAM Import**'],
    ARRAY['ntp', '**Enable NTP server config generation**', '**Enable NTP Server Config Generation**'],
    ARRAY['settings', '**DHCP → DNS Auto-Registration:**', '**DHCP to DNS Auto-Registration:**'],
    ARRAY['backup-restore', '**To go back** (superadmin-only):', '**To go back** (super admins only):'],
    ARRAY['backup-restore', '**Scheduled backups** (superadmin-only) run', '**Scheduled backups** (super admins only) run'],
    ARRAY['backup-restore', 'access to them is superadmin-only', 'only super admins can get them'],
    ARRAY['backup-restore', '**Restoring screenshots** (superadmin-only)', '**Restoring screenshots** (super admins only)'],
    ARRAY['system-updates', '**Versions this server gets**', '**Versions This Server Gets**'],
    ARRAY['chromebook-setup', 'already says **Set up**', 'already says **Set Up**'],
    ARRAY['system-updates', '**Schedule for**', '**Schedule For**'],
    ARRAY['system-updates', 'Only superadmins can', 'Only super admins can'],

    -- Steps
    ARRAY['system-updates',
      'To see which version each server in a cluster is running, open **High Availability**.',
      $kb$**If an update doesn't start,** check the program that starts it. On the primary server, run `systemctl status classguard-update-watcher.timer`. It should say `active`.

To see which version each server in a cluster is running, open **High Availability**.$kb$],
    ARRAY['lost-mode',
      $kb$- The **lock-screen message is a single static, domain-wide setting**, configured once in Google Admin Console. This page can't customize the message per incident.$kb$,
      $kb$- The **message on the lock screen** is the same for every device. Set it in Google Admin under **Devices > Chrome > Settings > Device > Device disabling**.$kb$],
    ARRAY['ntp',
      '- **Devices** lists the devices that get their time from ClassGuard.',
      $kb$- **Devices** lists the devices that get their time from ClassGuard.

**Give your network the time**

1. Turn on **Enable NTP Server Config Generation** and list the networks that may use it.
2. Set **NTP Server** under **DHCP** (option 42) to the address of every ClassGuard server. Each server answers at its own address, not at the shared one.
3. Leave **Local Stratum Fallback** at 10. With it, ClassGuard keeps answering when it can't reach any other time server, so your devices still agree with each other.$kb$],
    ARRAY['security-scan',
      'Treat those first.',
      $kb$Treat those first. A match is rare, because that list is mostly about network equipment. No matches doesn't mean that the scan failed.$kb$],
    ARRAY['settings',
      '**Settings that live elsewhere:**',
      $kb$**IPv6 lookups**

- **Upstream DNS Servers (IPv6)** are asked first, then the IPv4 servers. Most public servers answer questions about IPv6 over IPv4 too, so you rarely need this.
- **Block Page IPv6** is where blocked IPv6 lookups go. If it's blank, ClassGuard answers that the name doesn't exist, and the device uses the IPv4 block page.

**DHCP to DNS Auto-Registration**

1. Turn it on and choose the zone.
2. ClassGuard checks every 5 minutes and adds an A record for each device that has a name.
3. It removes a record when the address expires or changes. It never changes records you made by hand.

**Change how long DNS logs are kept**

Run this on the primary server, with the number of days you want:

```
docker exec classguard-postgres psql -U classguard -d classguard \
  -c "SELECT remove_retention_policy('dns_logs')" \
  -c "SELECT add_retention_policy('dns_logs', INTERVAL '90 days')"
```

For browsing history, use `browser_history` instead of `dns_logs`. With fewer days, the older entries are deleted for good.

**Settings that live elsewhere:**$kb$],
    ARRAY['ha-cluster',
      'so the site opens securely. Every server gets the certificate and the domain name within a few minutes.',
      $kb$so the site opens securely. Every server gets the certificate and the domain name within a few minutes.

- **With Cloudflare or Route 53:** enter the provider's key. ClassGuard adds a TXT record to prove that the domain is yours, and no port has to be open to the internet.
- **Over port 80:** point the domain at your public address, and forward ports 80 and 443 to the server.
- **By hand:** add the TXT record the page shows. You do this again for each renewal. The other two renew by themselves.$kb$],
    ARRAY['ha-cluster',
      '**Add a server.** Click',
      $kb$**If two servers are both the primary,** decide which one has the data to keep. Changes made only on the other one are lost. Turn the other one off. To use it again as a standby, add it as described below, which replaces its data.

**Add a server.** Click$kb$],
    ARRAY['vpn',
      '**Profiles** decide what people can reach.',
      $kb$The VPN uses IKEv2 at the shared address. Any device that supports SCEP can get a certificate from ClassGuard.

**Macs and iPads with Mosyle**

1. Download the CA certificate from **Overview**.
2. In Mosyle, make a SCEP profile with the values on the **Device Setup** tab. Set **Subject** to `CN=%Email%`, so that **Sessions** shows who is connected.
3. Click **Create from Certificate…** beside **Fingerprint** and upload the CA certificate.
4. Make the VPN profile with the values on the tab.
5. Assign both to users, not only to devices.

**Chromebooks**

1. Install Google's Cloud Certificate Connector on a Windows computer that stays on and can reach the ClassGuard server.
2. In Google Admin, go to **Devices > Networks > Certificates** and enter the SCEP values from the tab.
3. Add the VPN network, for one organizational unit first.

Google is changing how certificates are set up during 2026, so check Google's current steps.

**Windows**

With Intune or another MDM, use the SCEP and VPN values on the tab. Without one:

1. Download the script and read it.
2. Put `scepclient.exe` and the CA certificate in the same folder.
3. Run the script on the laptop as an administrator.

**Profiles** decide what people can reach.$kb$],
    ARRAY['integrations',
      'Wi-Fi and switch controllers are added under **Network Infrastructure**.',
      $kb$## Google

**Sign in with Google**

1. In the [Google Cloud Console](https://console.cloud.google.com/), go to **APIs & Services > Credentials** and create an OAuth client ID of the type **Web application**.
2. Add your ClassGuard address followed by `/auth/callback` as an authorized redirect URI.
3. Enter the client ID and secret in ClassGuard.

**YouTube categories**

1. In the Google Cloud Console, go to **APIs & Services > Library** and turn on **YouTube Data API v3**.
2. Under **Credentials**, create an API key and restrict it to that API.
3. Paste the key in ClassGuard. Results are kept for 24 hours. The free quota is 10,000 units a day.

**Secure LDAP** checks a person's Google password for Wi-Fi sign-in, with EAP-TTLS and PAP. It works for every domain and organizational unit in your Workspace. ClassGuard connects out to Google, so no port has to be open.

## Mosyle

1. In Mosyle, make an administrator account that is only for ClassGuard.
2. Enter the access token, email and password. ClassGuard signs in again by itself every 24 hours.

## Zammad

1. In Zammad, make an API token. Its account needs the permissions listed on the page.
2. Enter the address and the token in ClassGuard.
3. Choose a group for each kind of alarm. Use a private group for safety alerts.
4. To see time per agent, turn on **Time Accounting** in Zammad under **Admin > Settings > Ticket**.

## Zabbix

1. Download the template. In Zabbix, import it under **Data collection > Templates**.
2. Under **Data collection > Hosts**, click **Create host**. Name it `ClassGuard`, choose the template **ClassGuard system by HTTP**, pick a host group and leave the interfaces empty. One host covers all servers.
3. On the host's **Macros** tab, add `{$CLASSGUARD.TOKEN}` with the token, as secret text. Don't add it to the template, because importing a newer one clears it.
4. After two minutes, look at the host's dashboards under **Monitoring > Hosts**.
5. Optional: enter the address of the Zabbix server, and every ClassGuard server installs the Zabbix agent.

**Wall display with Zabbix 8.0**

1. Download the dashboard. In Zabbix, import it under **Dashboards > All dashboards**.
2. If Zabbix says that it ignored missing references, correct the host name or import the newest template, then import the dashboard again.
3. Share the dashboard if the screen signs in as another user.
4. Open it in full screen and press F11. It fits 1920 × 1080 and the dark theme.
5. Download it again when you start using DHCP or RADIUS, or have more than 4 servers.

**Wall display without Zabbix:** open the kiosk link on the screen. Add `rotate=1` to the address to change panels every 20 seconds.

## API Tokens

1. Add a token and copy its value.
2. In the other program, send it in the `X-ClassGuard-Token` header.
3. To replace a token that may have leaked, choose **Regenerate**. To stop it and keep its setup, choose **Deactivate**.

## Import from phpIPAM

1. Export the phpIPAM database with `mysqldump` as a `.sql` file.
2. Upload it once. Folders without a network address are skipped, and their subnets go into the section itself.

Wi-Fi and switch controllers are added under **Network Infrastructure**.$kb$]
  ]
  LOOP
    UPDATE kb_articles SET content = replace(content, c[2], c[3]), content_version = '0.79.2', updated_at = NOW()
    WHERE slug = c[1] AND position(c[2] IN content) > 0;
    IF NOT FOUND THEN RAISE NOTICE 'not found: % %', c[1], left(c[2], 60); END IF;
  END LOOP;
END $$;
