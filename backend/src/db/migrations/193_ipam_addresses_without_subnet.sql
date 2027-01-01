-- The Classic DHCP view is gone (v0.56.1). Addresses added there, or reserved
-- under DHCP, had no IPAM subnet and so showed on no IPAM page. Put each one in
-- the smallest documented network that holds it.
UPDATE ip_addresses ia SET ipam_subnet_id = (
  SELECT s.id FROM ipam_subnets s WHERE ia.ip <<= s.subnet ORDER BY masklen(s.subnet) DESC LIMIT 1)
WHERE ia.ipam_subnet_id IS NULL;

-- Only while the article still has the sentence ClassGuard shipped.
UPDATE kb_articles SET content_version = '0.56.1', updated_at = NOW(), content = replace(content,
  'An **Alert threshold** marks a subnet that is getting full.',
  'An **Alert threshold** marks a subnet that is getting full.

**Addresses DHCP could give away.** Open a subnet to see a warning when an address you documented is inside the DHCP pool but isn''t reserved, because DHCP could give it to another device. Click **Reserve** beside the address, or change the pool so that it leaves the address out.')
WHERE slug = 'ipam' AND strpos(content, 'An **Alert threshold** marks a subnet that is getting full.') > 0
  AND strpos(content, 'Addresses DHCP could give away') = 0;
