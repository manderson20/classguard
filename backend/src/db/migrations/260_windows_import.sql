-- Windows Import: brings DHCP networks and DNS zones over from a Windows
-- server, switched off until someone turns them on.
ALTER TABLE dhcp_subnets      ADD COLUMN IF NOT EXISTS excluded_ranges TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE dhcp_subnets      ADD COLUMN IF NOT EXISTS windows_import BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE dns_zones         ADD COLUMN IF NOT EXISTS windows_import BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE dns_forward_zones ADD COLUMN IF NOT EXISTS windows_import BOOLEAN NOT NULL DEFAULT false;

-- DNS allows 0 to 65535 for these; a smallint stops at 32767.
ALTER TABLE dns_zone_records ALTER COLUMN priority TYPE INTEGER, ALTER COLUMN weight TYPE INTEGER, ALTER COLUMN port TYPE INTEGER;

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'windows-import', 'Windows Import', 'DNS & Network',
  $kb$Copies the DHCP networks and DNS zones of a Windows server to ClassGuard, so that ClassGuard can take over from it. DHCP gives devices their network address, and DNS turns names into addresses.

**Import**

1. Click **Copy script**. On the Windows server, open PowerShell as administrator, paste the script and press Enter. It only reads, and saves one file on the desktop.
2. Click **Choose file** and pick that file. ClassGuard shows everything it found. Nothing is saved yet.
3. Open **things to know** under each network and zone. It lists what can't be copied, such as Windows policies.
4. Tick what you want and click **Import switched off**. Nothing changes for your devices.

**The day you switch**

1. Run the script again, so that the file has the addresses in use at that moment.
2. Pick the new file and tick the network you want to move. You can move one network at a time.
3. Turn that network off in Windows, and have your router send its DHCP requests to ClassGuard. See **Relay** under **DHCP**.
4. Click **Import and turn on**. Devices keep the address they have.

To go back, turn the network off under **DHCP** and on again in Windows.

**Good to know**

- Importing again replaces what you imported before, as long as it is still off. It never changes something that is on, or that you made in ClassGuard.
- **DNS servers that devices get** is normally your ClassGuard servers. Choose the ones in Windows if you want to move DHCP first and DNS later.
- Windows computers that are joined to a domain find it through DNS, and the domain's servers update those records themselves. ClassGuard only has a copy from the day you import. While you still use the domain, leave its zone out and add a **DNS Forward Zone** to the Windows server instead, under **Network Infrastructure**.

**Permission:** Edit for "DHCP & DHCPv6", "DNS Records" or "Network Infrastructure", each for its own part.$kb$,
  ARRAY['/admin/windows-import'], '0.60.0'
) ON CONFLICT (slug) DO NOTHING;

-- Help articles, only if they still have the text ClassGuard shipped (see 107).
UPDATE kb_articles SET content_version = '0.60.0', updated_at = NOW(),
  content = replace(content,
    $kb$**Import Windows Scope** copies a scope from a Windows DHCP server. Click **Preview** first, because the import starts serving those addresses right away.$kb$,
    $kb$**Turn on** and **Turn off** decide whether ClassGuard gives out addresses on a subnet. **Excluded Addresses** are never given out, such as `10.0.0.5-10.0.0.9, 10.0.0.20`. A reservation can use any address in the subnet, also an excluded one.

**Import from Windows** copies the networks of a Windows DHCP server. See **Windows Import**.$kb$)
WHERE slug = 'dhcp' AND md5(content) = 'ca66fa630a6de6c1189b5e1ced8bd8f1';

UPDATE kb_articles SET content_version = '0.60.0', updated_at = NOW(),
  content = replace(content,
    $kb$- **Import Windows Zone** copies a zone exported from a Windows DNS server. Click **Preview** first.$kb$,
    $kb$- **Import from Windows** copies the zones of a Windows DNS server. See **Windows Import**.
- A record named `*` answers for every name in the zone that has no record of its own.
- A CNAME record gives a name a second name. It can point to a name outside your zones too.$kb$)
WHERE slug = 'dns-records' AND md5(content) = '15ee89166722f91ee56b07e009e95ecd';
