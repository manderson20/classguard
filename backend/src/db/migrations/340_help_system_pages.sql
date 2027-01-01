-- The System pages in the new style: where buttons and tabs are now. Only
-- changes a sentence that is still the one ClassGuard shipped, so what a school
-- edited itself stays.
DO $$
DECLARE c TEXT[];
BEGIN
  FOREACH c SLICE 1 IN ARRAY ARRAY[
    ARRAY['vpn',
      $kb$2. Under **Certificate Authority**, generate$kb$,
      $kb$2. On **Overview**, under **Certificate Authority**, generate$kb$],
    ARRAY['vpn',
      $kb$**High Availability** lists them.
5. Follow **Device Setup Instructions** for$kb$,
      $kb$They are listed under **High Availability > Firewall Ports**.
5. Follow the steps on the **Device Setup** tab for$kb$],
    ARRAY['vpn',
      $kb$**VPN Profiles** decide what$kb$,
      $kb$**Profiles** decide what$kb$],
    ARRAY['backup-restore',
      $kb$The scheduled encrypted backups below aren't copied$kb$,
      $kb$The encrypted backups on the **Schedule** tab aren't copied$kb$],
    ARRAY['backup-restore',
      $kb$**Manual export** downloads$kb$,
      $kb$**By hand,** on the **Backup File** tab: this downloads$kb$],
    ARRAY['backup-restore',
      $kb$schedule in the Scheduled Backups section; the file table$kb$,
      $kb$schedule on the **Schedule** tab; the file table$kb$],
    ARRAY['ntp',
      $kb$- **Servers to watch:** click **+ Add Server** to add$kb$,
      $kb$- **Servers to Watch:** click **Add Server** to add$kb$],
    ARRAY['ntp',
      $kb$- **Serve time to your network:** turn on$kb$,
      $kb$- **Time Server:** to give your network the time, turn on$kb$],
    ARRAY['ntp',
      $kb$- **Devices Polling This Server** lists$kb$,
      $kb$- **Devices** lists$kb$],
    ARRAY['bell-schedule', $kb$**+ New Schedule**$kb$, $kb$**New Schedule**$kb$],
    ARRAY['roster-sync', $kb$**+ Add school**$kb$, $kb$**Add school**$kb$],
    ARRAY['settings',
      $kb$Settings for the whole system.

$kb$,
      $kb$Settings for the whole system, on pages you choose from the menu on the left. On a phone it is a list at the top.

$kb$],
    ARRAY['settings',
      $kb$- **DNS & Retention:**
$kb$,
      $kb$- **DNS:**
$kb$],
    ARRAY['settings',
      $kb$  - **Screen Time and App Use:** how long$kb$,
      $kb$- **Screen Time & Retention:**
  - **Screen Time and App Use:** how long$kb$],
    ARRAY['mac-app-use',
      $kb$**Settings > DNS & Retention > Screen Time and App Use**$kb$,
      $kb$**Settings > Screen Time & Retention > Screen Time and App Use**$kb$],
    ARRAY['mac-app-use',
      $kb$**Settings**, on the **DNS & Retention** tab$kb$,
      $kb$**Settings > Screen Time & Retention**$kb$],
    ARRAY['screen-time',
      $kb$**Settings**, on the **DNS & Retention** tab$kb$,
      $kb$**Settings > Screen Time & Retention**$kb$],
    ARRAY['dns-records',
      $kb$**Settings**, on the **DNS & Retention** tab$kb$,
      $kb$**Settings > DNS**$kb$],
    ARRAY['dhcp',
      $kb$**Settings**, on the **DNS & Retention** tab$kb$,
      $kb$**Settings > DNS**$kb$],
    ARRAY['unblock-requests',
      $kb$Under **Settings**, on the **Branding** tab, choose$kb$,
      $kb$Under **Settings > Branding**, choose$kb$],
    ARRAY['filter-bypass',
      $kb$under **Settings**, on the **Time Zone** tab.$kb$,
      $kb$under **Settings > Time Zone**.$kb$],
    ARRAY['safety-alerts',
      $kb$under **Settings**, on the **Communications** tab, and$kb$,
      $kb$under **Settings > Communications**, and$kb$],
    ARRAY['integrations',
      $kb$You only see the tabs your roles allow.$kb$,
      $kb$Each has its own page in the menu on the left, or in the list at the top on a phone. **Google Workspace** has a menu of its own. You only see the pages your roles allow.$kb$],
    ARRAY['infosec-iq',
      $kb$under **Integrations**, on the **Infosec IQ** tab.$kb$,
      $kb$under **Integrations > Infosec IQ**.$kb$],
    ARRAY['infosec-iq',
      $kb$running a sync on the **Infosec IQ** tab.$kb$,
      $kb$clicking **Sync Now** there.$kb$],
    ARRAY['ipam',
      $kb$under **Integrations**, on the **IPAM Import** tab.$kb$,
      $kb$under **Integrations > IPAM Import**.$kb$],
    ARRAY['chat-audit',
      $kb$**Settings**, on the **DNS & Retention** tab$kb$,
      $kb$**Settings > Screen Time & Retention**$kb$],
    ARRAY['screenshots',
      $kb$**Settings**, on the **DNS & Retention** tab$kb$,
      $kb$**Settings > Screen Time & Retention**$kb$],
    ARRAY['ha-cluster',
      $kb$another server takes over by itself. To install a new version, see **System Updates**.
$kb$,
      $kb$another server takes over by itself. To install a new version, see **System Updates**.

The pages are in the menu on the left, or in a list at the top on a phone. **Servers** shows every server and, below them, what still has to be set up.
$kb$],
    ARRAY['ha-cluster',
      $kb$Every server says **Encrypted connection** in the list. If one says that the connection isn't encrypted yet, update$kb$,
      $kb$The **Connection** column says **Encrypted** for every other server. If one says **Not encrypted yet**, update$kb$],
    ARRAY['ha-cluster',
      $kb$highest number under **Failover Order** takes over$kb$,
      $kb$highest number under **Failover Order**, on the **Shared Address** page, takes over$kb$],
    ARRAY['ha-cluster',
      $kb$Click **Promote to Primary** on it, or turn on **Automatic Database Promotion** ahead of time.$kb$,
      $kb$Open **High Availability** on that standby and click **Make Primary**, or turn on **Automatic Promotion** ahead of time.$kb$],
    ARRAY['ha-cluster',
      $kb$Click **+ Add Server** to get an invite token. On the new server, open **High Availability**, go to **Join a Primary Cluster**, and$kb$,
      $kb$Click **Add Server** to get an invite token. On the new server, open **High Availability**, go to **Join a Cluster**, and$kb$],
    ARRAY['ha-cluster',
      $kb$**Firewall / Ports Reference** lists$kb$,
      $kb$**Firewall Ports** lists$kb$]
  ] LOOP
    UPDATE kb_articles SET content = replace(content, c[2], c[3]), content_version = '0.75.0', updated_at = NOW()
    WHERE slug = c[1] AND position(c[2] IN content) > 0 AND position(c[3] IN content) = 0;
  END LOOP;
END $$;
