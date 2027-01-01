-- DNS & Network in the help articles: the new page names, button names in
-- Title Case, and the steps that used to be long notes on the pages. Only
-- changes text that is still what ClassGuard shipped, so what a school edited
-- itself stays.
UPDATE kb_articles SET title = 'IP Address Management', content_version = '0.74.4', updated_at = NOW()
WHERE slug = 'ipam' AND title = 'IPAM';
UPDATE kb_articles SET title = 'Network Access (RADIUS)', content_version = '0.74.4', updated_at = NOW()
WHERE slug = 'radius' AND title = 'RADIUS / NAC';

DO $$
DECLARE c TEXT[];
BEGIN
  FOREACH c SLICE 1 IN ARRAY ARRAY[
    -- Names
    ARRAY['groups', '**RADIUS / NAC**', '**Network Access (RADIUS)**'],
    ARRAY['network-infra', '**IPAM** and **RADIUS / NAC** fill in', '**IP Address Management** and **Network Access (RADIUS)** fill in'],
    ARRAY['dhcp', '**IPAM** is where you plan', '**IP Address Management** is where you plan'],
    ARRAY['reports', '- **IPAM Subnet Utilization:** how full each network is (IPAM is IP Address Management)', '- **Subnet Utilization:** how full each network is'],
    ARRAY['network-tools', '**Public IP Address (per node):**', '**Public IP Address (Per Server):**'],
    ARRAY['dns-logs', '**All queries**', '**All Queries**'],
    ARRAY['dns-logs', '**Show why it was blocked**', '**Show Why It Was Blocked**'],
    ARRAY['dns-logs', '**Allow this domain**', '**Allow This Domain**'],
    ARRAY['phone-system', '**Show this phone in the printed directory**', '**Show This Phone in the Printed Directory**'],
    ARRAY['windows-import', '**Copy script**', '**Copy Script**'],
    ARRAY['windows-import', '**Choose file**', '**Choose File**'],
    ARRAY['windows-import', '**DNS servers that devices get**', '**DNS Servers That Devices Get**'],
    ARRAY['radius', '**Disconnect port**', '**Disconnect Port**'],
    ARRAY['radius', '**Remove from list anyway**', '**Remove from List Anyway**'],
    ARRAY['radius', '**Change shared secret**', '**Change Shared Secret**'],
    ARRAY['radius', 'clicks **Turn on**.', 'clicks **Turn On**.'],
    ARRAY['radius', '**Certificate requests**', '**Certificate Requests**'],
    ARRAY['radius', '**Sign-in Log**', '**Sign-In Log**'],
    ARRAY['ipam', '**Presence scanning**', '**Presence Scanning**'],
    ARRAY['ipam', '**Alert threshold**', '**Alert Threshold**'],
    ARRAY['ipam', 'IPAM stands for IP Address Management.', 'This is often called IPAM.'],
    ARRAY['ipam', 'on an empty IPAM.', 'before you add any networks here.'],

    -- Steps
    ARRAY['ipam',
      'Use CSV files on the **Subnets** page.',
      'Use CSV files on the **Subnets** page. Write each subnet with its size, such as 10.10.0.0/24. If your file has the address and the mask in two columns, combine them first.'],
    ARRAY['dhcpv6',
      'Open **Router setup required** at the top of the page for the steps.',
      $kb$**Router Setup Required** at the top of the page is the short version of these steps:

1. In the router's IPv6 settings for your network, choose DHCPv6 or Stateful DHCPv6, not SLAAC only.
2. Turn on the Managed flag (M-flag) in Router Advertisements. On UniFi: IPv6 > LAN > RA > Mode: Managed.
3. In ClassGuard, add each subnet and set **DNS Servers** to ClassGuard's own IPv6 address.
4. Save, then connect a test device.
5. Check that the device is listed under **Active Leases**, and that it uses ClassGuard's address as its DNS server.$kb$],
    ARRAY['dhcpv6',
      $kb$Find a device's DUID under **Active Leases** once it has an address.$kb$,
      $kb$Find a device's DUID under **Active Leases** once it has an address, or in the device's own DHCPv6 log. It looks like 00:03:00:01:aa:bb:cc:dd:ee:ff.$kb$],
    ARRAY['network-infra',
      '**Other pages rely on this.**',
      $kb$**Use ClassGuard with Active Directory**

1. Under **DNS Forward Zones**, add your internal domain, such as school.local, and the addresses of your domain controllers.
2. Set ClassGuard as the DNS server on the Windows computers.
3. Sign in on one of them and check that it still reaches the domain. Lookups for this domain aren't filtered.

**Other pages rely on this.**$kb$],
    ARRAY['radius',
      $kb$Google sign-in needs **Secure LDAP** under **Integrations > Google Workspace**.$kb$,
      $kb$Google sign-in needs **Secure LDAP** under **Integrations > Google Workspace**.

To write a policy:

1. Choose who it's for under **Applies To**. A policy for an OU also covers the OUs below it, and follows people when the Google sync moves them. An email domain that is denied is checked first, so it wins over every other policy. People have to be in **Users** to sign in.
2. Enter the network under **SSID**. It's required for an OU, an email domain or everyone, so that a policy can't apply to every network by accident.
3. Choose whether they can connect, and the VLAN if they need one.
4. Add a policy for everyone on the same network that denies access, so that only the people you chose can connect.

Devices that sign in by their MAC address follow **Devices / NAC** instead.$kb$],
    ARRAY['radius',
      $kb$and applies it to your Wi-Fi networks.$kb$,
      $kb$and applies it to your Wi-Fi networks:

1. Set the shared address and secret under **High Availability** first.
2. Create the profile.
3. Use it for 802.1X on networks where people sign in, and for MAC authentication on networks for school devices.

A VLAN from a Wi-Fi policy is used in every building. Without one, the device gets the building's own network.$kb$],
    ARRAY['radius',
      $kb$so sign-ins keep working when another server takes over.$kb$,
      $kb$so sign-ins keep working when another server takes over. On the equipment, set the primary RADIUS server to the shared address and the second one to the standby server's own address, with a timeout of 5 seconds and 3 tries.$kb$],
    ARRAY['radius',
      $kb$- If a device doesn't connect, look at$kb$,
      $kb$- Chromebooks can't ask ClassGuard for a certificate directly. Install Google's Cloud Certificate Connector on a Windows computer on your network.
- If a device doesn't connect, look at$kb$]
  ] LOOP
    UPDATE kb_articles SET content = replace(content, c[2], c[3]), content_version = '0.74.4', updated_at = NOW()
    WHERE slug = c[1] AND position(c[2] IN content) > 0 AND position(c[3] IN content) = 0;
  END LOOP;
END $$;
