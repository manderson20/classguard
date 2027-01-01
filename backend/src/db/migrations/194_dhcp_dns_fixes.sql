-- DHCP: an empty DNS server list now means "this cluster's own servers". The
-- old default told devices to ask themselves (127.0.0.1), which never works.
ALTER TABLE dhcp_subnets ALTER COLUMN dns_servers DROP DEFAULT;
UPDATE dhcp_subnets SET dns_servers = NULL WHERE dns_servers = ARRAY['127.0.0.1'::inet];
UPDATE ipam_subnets SET dns_servers = '{}' WHERE dns_servers = ARRAY['127.0.0.1'::inet];

-- The DHCP page shows and edits lease_time_seconds, but the DHCP server is sent
-- valid_lifetime_seconds, which editing never changed.
UPDATE dhcp_subnets SET valid_lifetime_seconds = lease_time_seconds
WHERE lease_time_seconds IS NOT NULL AND valid_lifetime_seconds IS DISTINCT FROM lease_time_seconds;

-- The Boot File button used a name the DHCP server doesn't know, which made it
-- refuse every later change as well.
UPDATE dhcp_options SET option_name = 'boot-file-name' WHERE option_name = 'bootfile-name';

-- DNS forward zones: servers to ask when forward_to doesn't answer, in order.
ALTER TABLE dns_forward_zones ADD COLUMN IF NOT EXISTS forward_to_backup INET[] NOT NULL DEFAULT '{}';

-- Help articles. As in migration 107, only updated while they still have the
-- text ClassGuard shipped, so a school's edits are kept.
UPDATE kb_articles SET content_version = '0.57.0', updated_at = NOW(),
  content = replace(content,
    $kb$Changes go to Kea when you save, and ClassGuard sends everything again every 10 minutes. **Sync to Kea** does it right away.$kb$,
    $kb$**DNS servers.** Leave them empty on a subnet and its devices use your ClassGuard servers. Fill them in to use others.

**Relay.** Devices on other VLANs (virtual networks) only reach ClassGuard if your router relays DHCP for that VLAN. Enter the primary server's own address as the relay target, not the shared one, because DHCP runs only on the primary.

Changes go to Kea when you save. If Kea restarts, such as during an update, ClassGuard sends it everything again within about 15 seconds. **Sync to Kea** does it right away.$kb$)
WHERE slug = 'dhcp' AND md5(content) = '35bb276dd54ae0d793f5c0eeeeb2bebf';

UPDATE kb_articles SET content_version = '0.57.0', updated_at = NOW(),
  content = replace(content,
    $kb$so school computers can use ClassGuard for DNS and still find their domain.$kb$,
    $kb$so school computers can use ClassGuard for DNS and still find their domain. If the domain has several DNS servers, enter them all with commas between them. ClassGuard asks the first one, and the next if it doesn't answer.$kb$)
WHERE slug = 'network-infra' AND md5(content) = '752066bb89fa63c8fc5fda0e6f6cf46a';
