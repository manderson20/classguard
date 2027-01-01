-- Help articles, only if they still have the text ClassGuard shipped (see 107).
UPDATE kb_articles SET content_version = '0.65.0', updated_at = NOW(),
  content = replace(replace(content,
    $kb$Enter the primary server's own address as the relay target, not the shared one, because DHCP runs only on the primary.$kb$,
    $kb$Enter each server's own address as a relay target, not the shared one. With two servers, enter both. The top of this page shows the addresses.

**Two servers.** With a second ClassGuard server, both know every address that was given out. One of them answers devices. If it stops, the other one takes over after 15 to 30 seconds and devices keep their address. When the first server is back, it copies the list and continues. The top of this page shows which server gives out addresses and whether the other is ready. This starts by itself when a server joins as a standby. The two need to reach each other on TCP port 8001, and the connection is encrypted. With more than two servers, the standby with the highest failover priority is the second one.$kb$),
    $kb$Changes go to Kea when you save.$kb$,
    $kb$Changes go to Kea when you save. With two servers, no new addresses are given out for about 5 seconds after a change, while they compare their lists. If the other server is off, it takes about 15 seconds. Devices ask again by themselves.$kb$)
WHERE slug = 'dhcp' AND md5(content) = 'fdafa7de93e42909f21daaf5613727c1';

UPDATE kb_articles SET content_version = '0.65.0', updated_at = NOW(),
  content = replace(content,
    $kb$- DHCP runs on the primary server only, so new devices get no address while that server restarts. Devices that have an address keep it.$kb$,
    $kb$- With two servers, the other one gives out addresses while the server that does so restarts. Devices that have an address keep it. IPv6 addresses (DHCPv6) come from the primary server only.$kb$)
WHERE slug = 'system-updates' AND md5(content) = '366e7ee00a75f8cb42915503892ad01a';

UPDATE kb_articles SET content_version = '0.65.0', updated_at = NOW(),
  content = content || $kb$

**DHCP.** One standby server also takes over giving out addresses, without waiting for a promotion. See **DHCP**.$kb$
WHERE slug = 'ha-cluster' AND md5(content) = 'c810353bea0e973b59ad2a793e220346';
